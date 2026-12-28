// nodebb-plugin-newsletter
// index

/* eslint-disable comma-dangle */

// Import base modules.
const { api, batch, controllerHelpers, db, Emailer, User, Groups, Meta, Pagination, Plugins, Posts, Privileges, routeHelpers, Topics, translator, SocketAdmin, SocketPlugins, winston, nconf, jwt, validator } = require('./nodebb.js')

// Sent newsletters shown per page of the ACP history.
const HISTORY_PER_PAGE = 20

// Global privilege for sending newsletters. Administrators always have it.
const PRIVILEGE = 'newsletter:send'

// Emails sent at the same time while sending a newsletter.
const SEND_BATCH_SIZE = 25

// Stop sending when this many emails fail before any get through, because the rest will most
// likely fail too. Waiting for each of them to time out could take hours on a big forum.
const MAX_FIRST_FAILURES = 100

// Users looked up at the same time while sending a newsletter.
const USER_BATCH_SIZE = 500

// The saved global email blocklist, applied to every newsletter.
const BLOCKLIST_KEY = 'plugin-newsletter:blocklist'

// Groups that aren't offered as recipients.
// Administrators are listed separately, and banned or unverified users never receive newsletters.
// A group called "everyone" would be mistaken for the Everyone option, and go to all users.
const EXCLUDED_GROUPS = ['administrators', 'everyone', 'registered-users', 'banned-users', 'unverified-users']

// Longest subject accepted, in characters.
const MAX_SUBJECT_LENGTH = 255

// Signing algorithm for unsubscribe tokens. Verification only accepts this one.
const TOKEN_ALGORITHM = 'HS256'

// Users who are sending a newsletter right now. One send per user at a time.
const sending = new Set()

// Newsletters that are being posted as a topic right now.
const posting = new Set()

// Logging, with a [Newsletter] prefix.
const log = {
  info (msg) { winston.info(`[Newsletter] ${msg}`) },
  verbose (msg) { winston.verbose(`[Newsletter] ${msg}`) },
  warn (msg) { winston.warn(`[Newsletter] ${msg}`) },
}

// Hook: static:app.load
exports.load = async data => {
  log.info('Initializing Newsletter...')

  const { router } = data

  // Get the names of all member groups.
  // Hidden groups are only included for administrators.
  async function getGroups (includeHidden = true) {
    let groups = await db.getSortedSetRevRange('groups:createtime', 0, -1)

    groups = groups.filter(group => !group.startsWith('cid:') && !Groups.isPrivilegeGroup(group) && !EXCLUDED_GROUPS.includes(group))

    if (!includeHidden) {
      const fields = await Groups.getGroupsFields(groups, ['hidden'])
      groups = groups.filter((group, i) => fields[i] && !parseInt(fields[i].hidden, 10))
    }

    groups = groups.map(group => ({
      name: group
    }))

    return groups
  }

  async function assertCanSend (uid) {
    if (!await canSend(uid)) throw new Error('[[error:no-privileges]]')
  }

  // Render a newsletter body from markdown/raw post content.
  async function parseRaw (raw) {
    return prepareForEmail(await Plugins.hooks.fire('filter:parse.raw', String(raw)))
  }

  // Get the title and parsed first post of a topic.
  async function getTopicContent (tid, uid) {
    tid = cleanTid(tid)
    const topic = tid && await Topics.getTopicFields(tid, ['tid', 'title', 'slug', 'mainPid', 'deleted', 'newsletterSent'])

    if (!topic || !topic.tid) throw new Error('[[error:no-topic]]')

    // Privileges.topics.canRead would be simpler, but NodeBB only has it from 4.14.8.
    const [readable] = await Privileges.topics.filterTids('topics:read', [tid], uid)
    if (!readable) throw new Error('[[error:no-privileges]]')

    const post = await Posts.getPostData(topic.mainPid)
    if (!post) throw new Error('[[error:no-post]]')

    if (isDeleted(topic, post)) throw new Error('[[newsletter:error.topic-deleted]]')

    // Posts from other servers are saved as html. Some also have their markdown, but never edit html as markdown.
    const isLocal = /^\d+$/.test(String(post.pid))
    const raw = post.sourceContent || (isLocal ? post.content : '')

    await Posts.parsePost(post)

    return { topic, raw, content: prepareForEmail(post.content) }
  }

  // Render admin page.
  // NodeBB lets anyone with the admin:settings privilege open /admin/plugins/*, but only
  // administrators can use the socket methods this page needs. Templates are html that goes into
  // everyone's newsletters, so the page is for administrators too.
  async function render (req, res) {
    if (!await User.isAdministrator(req.uid)) return controllerHelpers.notAllowed(req, res)

    const historyCount = await db.sortedSetCard(HISTORY_KEY)
    const pageCount = Math.max(1, Math.ceil(historyCount / HISTORY_PER_PAGE))
    const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), pageCount)
    const start = (page - 1) * HISTORY_PER_PAGE

    const [newsletters, templates, blocklist] = await Promise.all([
      getHistory(start, start + HISTORY_PER_PAGE - 1),
      getTemplates(),
      getBlocklist(),
    ])

    res.render('admin/plugins/newsletter', {
      title: '[[newsletter:acp.title]]',
      newsletters,
      templates,
      blocklist: blocklist.join('\n'),
      pagination: Pagination.create(page, pageCount, req.query),
    })
  }

  routeHelpers.setupAdminPageRoute(router, '/admin/plugins/newsletter', render)

  // Unsubscribe links in newsletters. POST is the RFC 8058 one-click unsubscribe used by mail clients.
  routeHelpers.setupPageRoute(router, '/newsletters/unsubscribe/:token', unsubscribe)
  router.post('/newsletters/unsubscribe/:token', unsubscribePost)

  // Methods available to anyone with the newsletter:send privilege.
  // Admin-only options are checked inside each method.
  const Sockets = {}

  // Whether the user can send newsletters, and use the admin-only options.
  Sockets.canSend = async (socket) => {
    const [allowed, isAdmin] = await Promise.all([
      canSend(socket.uid),
      User.isAdministrator(socket.uid),
    ])

    return { canSend: allowed, isAdmin }
  }

  // The user clicked send.
  Sockets.send = async (socket, data) => {
    await assertCanSend(socket.uid)

    if (!data || typeof data !== 'object') throw new Error('[[error:invalid-data]]')

    // A big send can take a few minutes. Block a second one from the same user until it's done.
    const key = String(socket.uid)
    if (sending.has(key)) throw new Error('[[newsletter:error.already-sending]]')

    sending.add(key)

    try {
      return await send(socket, data)
    } finally {
      sending.delete(key)
    }
  }

  async function send (socket, data) {
    let { subject, body, raw, groups, override, blocklist, prefixTitle, tid, template } = data
    let topicUrl

    const isAdmin = await User.isAdministrator(socket.uid)

    groups = Array.isArray(groups) ? groups.map(String) : []
    blocklist = Array.isArray(blocklist) ? blocklist.map(String) : []
    subject = cleanSubject(subject)

    // Newsletter was sent from an existing topic.
    if (tid) {
      const topicContent = await getTopicContent(tid, socket.uid)
      const { topic, content } = topicContent

      // Use the checked topic id from here on, not the one that was sent in.
      tid = topic.tid
      topicUrl = `${nconf.get('url')}/topic/${topic.slug}`

      // Keep the raw content for the history, unless an administrator edited it.
      if (!isAdmin || typeof raw !== 'string') raw = topicContent.raw

      // Only administrators may send content that differs from the topic.
      if (!isAdmin) body = content
    } else if (!isAdmin) {
      // Non-admins can't send their own html, so render their markdown here.
      if (typeof raw !== 'string') throw new Error('[[error:invalid-data]]')
      body = await parseRaw(raw)
    }

    if (typeof body !== 'string') throw new Error('[[error:invalid-data]]')

    if (!isAdmin) body = keepPlaceholdersOutOfTags(body)

    // The newsletter before a template is applied, so it can be edited and re-sent later.
    const content = prepareForEmail(body)

    // Wrap the body in the selected template.
    const templateId = parseInt(template, 10) || 0
    if (templateId) {
      const { content: templateContent } = await getTemplate(templateId)
      body = applyTemplate(prepareForEmail(templateContent), content)
    } else {
      body = content
    }

    if (!subject) throw new Error('[[newsletter:error.no-subject]]')
    if (!content.trim()) throw new Error('[[newsletter:error.no-content]]')

    // Only administrators can override user subscription settings.
    if (override && !isAdmin) throw new Error('[[error:no-privileges]]')

    if (!groups.length) throw new Error('[[newsletter:error.no-groups]]')

    // Only allow groups from the send dialog. One of them may have been renamed or deleted since it opened.
    const allowed = (await getGroups(isAdmin)).map(group => group.name).concat(['everyone', 'administrators'])
    if (groups.some(group => !allowed.includes(group))) throw new Error('[[error:no-group]]')

    if (groups.includes('everyone')) groups = ['everyone']

    // The saved global blocklist always applies. The sender may add more addresses for this newsletter.
    const blocked = new Set((await getBlocklist()).concat(parseEmails(blocklist.join('\n'))))

    log.info(`UID ${socket.uid} is sending a newsletter to groups: "${groups}"`)

    const sets = groups[0] === 'everyone' ? ['users:joindate'] : groups.map(name => `group:${name}:members`)
    const uids = (await db.getSortedSetUnion({ sets, start: 0, stop: -1 })).filter(uid => parseInt(uid, 10) > 0)

    // Get the site Title.
    const title = await Meta.configs.get('title')

    // NodeBB 4.14 translates the finished email, which would turn [[...]] in the newsletter into other text or links.
    const emailBody = body.replace(/\[\[/g, '&#91;&#91;')

    let id
    let count = 0
    let failed = 0
    let firstError

    async function sendEmails (users) {
      const results = await Promise.allSettled(users.map(({ uid, username, userslug }) => Emailer.send('newsletter', uid, {
        subject,
        username,
        body: emailBody.split('{username}').join(escapeUsername(username)),
        title,
        userslug,
        url: nconf.get('url'),
        override,
        prefixTitle: !!prefixTitle,
        topicUrl,
      })))

      const sent = users.filter((user, i) => results[i].status === 'fulfilled').map(user => user.uid)

      results.forEach(({ status, reason }, i) => {
        if (status === 'fulfilled') return

        failed += 1
        firstError = firstError || reason
        log.warn(`Failed to send to UID ${users[i].uid}: ${reason && reason.message}`)
      })

      count += sent.length

      // These emails are out, so a problem with the history must not stop the rest.
      try {
        if (count) await record(sent)
      } catch (err) {
        log.warn(`Failed to save the newsletter in the history: ${err.message}`)
      }

      if (!count && failed >= MAX_FIRST_FAILURES) throw firstError
    }

    // Record the newsletter as soon as the first emails are out, and keep the numbers up to date.
    // If NodeBB stops halfway through, the history still shows that it was sent and to whom.
    async function record (sent) {
      if (!id) {
        id = await createHistory({
          uid: socket.uid,
          subject,
          body,
          content,
          groups,
          override: !!override,
          raw: typeof raw === 'string' ? raw : '',
          tid,
          template: templateId,
        })

        // Remember the topic was sent, so the dialog warns before sending it again.
        if (tid) await Topics.setTopicField(tid, 'newsletterSent', Date.now())
      }

      await updateHistory(id, { sent, count, failed })
    }

    await batch.processArray(uids, async (chunk) => {
      const users = await getRecipients(chunk, { override, blocked })

      await batch.processArray(users, sendEmails, { batch: SEND_BATCH_SIZE })
    }, { batch: USER_BATCH_SIZE })

    // Nothing went out (email probably isn't set up), so there's nothing in the history either.
    if (!count) throw firstError || new Error('[[newsletter:error.no-recipients]]')

    log.info(`Sent newsletter to ${count} user(s)${failed ? `, ${failed} failed` : ''}.`)

    return { id, count, failed }
  }

  // Render markdown the way it will look in the email, for the preview.
  Sockets.render = async (socket, data) => {
    await assertCanSend(socket.uid)

    if (!data || typeof data.raw !== 'string') throw new Error('[[error:invalid-data]]')

    return await parseRaw(data.raw)
  }

  // Get the title and parsed first post of a topic, for sending as a newsletter.
  Sockets.getTopic = async (socket, data) => {
    await assertCanSend(socket.uid)

    const { topic, content } = await getTopicContent(data && data.tid, socket.uid)

    return {
      tid: topic.tid,
      title: topic.title,
      content,
      newsletterSent: parseInt(topic.newsletterSent, 10) || null,
    }
  }

  // Get the newsletter templates, for the send dialog.
  Sockets.getTemplates = async (socket) => {
    await assertCanSend(socket.uid)

    return await getTemplates()
  }

  // Get groups list for in-topic sending.
  Sockets.getGroups = async (socket) => {
    await assertCanSend(socket.uid)

    return await getGroups(await User.isAdministrator(socket.uid))
  }

  SocketPlugins.newsletter = Sockets

  // Admin-only methods. The send methods are also kept here for compatibility.
  SocketAdmin.Newsletter = { ...Sockets }

  // Create or update a template.
  // edited: When the template was last saved, as far as the page knows. If another admin has saved
  //   it since then, saving is refused, because it would undo their changes.
  SocketAdmin.Newsletter.saveTemplate = async (socket, data) => {
    if (!data || typeof data.name !== 'string' || typeof data.content !== 'string') throw new Error('[[error:invalid-data]]')

    const name = data.name.trim()
    if (!name) throw new Error('[[newsletter:error.template-name]]')
    if (data.content.indexOf('{body}') === -1) throw new Error('[[newsletter:error.template-body]]')

    let id = parseInt(data.id, 10)

    if (id) {
      const saved = await getTemplate(id)

      // Templates from older versions have no time.
      if (String(saved.edited || '') !== String(data.edited || '')) throw new Error('[[newsletter:error.template-changed]]')
    } else {
      id = await db.incrObjectField('global', 'nextNewsletterTemplateId')
      await db.sortedSetAdd(TEMPLATES_KEY, Date.now(), id)
    }

    const template = { id, name, content: data.content, edited: Date.now() }
    await db.setObject(`${TEMPLATES_KEY}:${id}`, template)

    return template
  }

  SocketAdmin.Newsletter.deleteTemplate = async (socket, data) => {
    const id = data && parseInt(data.id, 10)
    if (!id) throw new Error('[[error:invalid-data]]')

    await Promise.all([
      db.sortedSetRemove(TEMPLATES_KEY, id),
      db.delete(`${TEMPLATES_KEY}:${id}`),
    ])
  }

  // Get a sent newsletter from the history, including its body.
  SocketAdmin.Newsletter.getHistoryItem = async (socket, data) => {
    const id = data && parseInt(data.id, 10)
    const newsletter = id && await db.getObject(`${HISTORY_KEY}:${id}`)

    if (!newsletter) throw new Error('[[newsletter:error.not-found]]')

    // Only keep the topic if it can still be sent. Without it, the newsletter can be sent again on its own.
    const tid = cleanTid(newsletter.tid)
    const topic = tid && await Topics.getTopicFields(tid, ['tid', 'mainPid', 'deleted'])
    const post = topic && topic.tid && await Posts.getPostFields(topic.mainPid, ['pid', 'deleted'])
    newsletter.tid = post && post.pid && !isDeleted(topic, post) ? tid : 0

    return newsletter
  }

  // Post a sent newsletter as a new topic, from its raw content.
  SocketAdmin.Newsletter.postAsTopic = async (socket, data) => {
    const id = data && parseInt(data.id, 10)
    const cid = data && parseInt(data.cid, 10)
    if (!id || !cid) throw new Error('[[error:invalid-data]]')

    // Two requests at once would both see that there's no topic yet, and both make one.
    if (posting.has(id)) throw new Error('[[newsletter:error.already-posted]]')

    posting.add(id)

    try {
      return await postAsTopic(socket, id, cid)
    } finally {
      posting.delete(id)
    }
  }

  async function postAsTopic (socket, id, cid) {
    const newsletter = await db.getObject(`${HISTORY_KEY}:${id}`)
    if (!newsletter) throw new Error('[[newsletter:error.not-found]]')
    if (!newsletter.raw) throw new Error('[[newsletter:error.no-raw]]')

    const oldTid = cleanTid(newsletter.tid)
    if (oldTid && await Topics.exists(oldTid)) throw new Error('[[newsletter:error.already-posted]]')

    // The same call the composer makes, so the topic also shows up live and reaches followers on other servers.
    const { tid, slug } = await api.topics.create(socket, {
      cid,
      title: newsletter.subject,
      content: newsletter.raw,
    })

    // Link the newsletter and the new topic, and mark the topic as already sent.
    await Promise.all([
      db.setObjectField(`${HISTORY_KEY}:${id}`, 'tid', tid),
      Topics.setTopicField(tid, 'newsletterSent', parseInt(newsletter.timestamp, 10) || Date.now()),
    ])

    return { tid, slug }
  }

  // Get the saved global blocklist.
  SocketAdmin.Newsletter.getBlocklist = async () => {
    return (await getBlocklist()).join('\n')
  }

  // Save the global blocklist.
  // blocklist: The list as it was edited.
  // previous: The list before the edit. If another admin changed the saved list since then, their
  //   changes are kept too. Otherwise, people they had just blocked would get newsletters again.
  SocketAdmin.Newsletter.saveBlocklist = async (socket, data) => {
    if (!data || typeof data.blocklist !== 'string') throw new Error('[[error:invalid-data]]')

    let emails = parseEmails(data.blocklist)

    if (typeof data.previous === 'string') {
      const edited = new Set(emails)
      const previous = new Set(parseEmails(data.previous))
      const current = await getBlocklist()

      emails = current.filter(email => edited.has(email) || !previous.has(email)).concat(emails.filter(email => !previous.has(email)))
    }

    emails = [...new Set(emails)]

    if (emails.length) {
      await db.set(BLOCKLIST_KEY, emails.join('\n'))
    } else {
      await db.delete(BLOCKLIST_KEY)
    }

    return emails.join('\n')
  }
}

// Get the users who can receive a newsletter, out of a list of uids.
async function getRecipients (uids, { override, blocked }) {
  const [users, settings] = await Promise.all([
    User.getUsersFields(uids, ['uid', 'email', 'username', 'userslug', 'banned', 'email:confirmed']),
    User.getMultipleUserSettings(uids),
  ])

  // Core skips users without a confirmed email, unless this is turned on.
  const includeUnverified = !!Meta.config.includeUnverifiedEmails
  if (includeUnverified) await addPendingEmails(users)

  return users.filter((user, i) => {
    if (!user || !user.uid || !user.email || !user.username) {
      log.verbose(`UID ${uids[i]} has no email or username, skipping...`)
      return false
    }

    const { uid, email } = user

    if (user.banned) {
      log.verbose(`UID ${uid} is banned, skipping...`)
      return false
    }

    if (!includeUnverified && !user['email:confirmed']) {
      log.verbose(`UID ${uid} has not confirmed their email, skipping...`)
      return false
    }

    if (!override && !isSubscribed(settings[i])) {
      log.verbose(`UID ${uid} is unsubscribed, skipping...`)
      return false
    }

    if (blocked.has(String(email).toLowerCase())) {
      log.verbose(`UID ${uid} is blocklisted, skipping...`)
      return false
    }

    return true
  })
}

// New users have no email in their profile until they confirm it. Until then it's only kept with
// the confirmation code. Core's emailer sends to that address, so the filters need it as well.
async function addPendingEmails (users) {
  const pending = users.filter(user => user && user.uid && !user.email)
  if (!pending.length) return

  // Not db.mget, which only returns one of the values on PostgreSQL (as of NodeBB 4.17.1).
  const codes = await Promise.all(pending.map(({ uid }) => db.get(`confirm:byUid:${uid}`)))
  const confirmations = await db.getObjects(codes.map(code => `confirm:${code}`))

  pending.forEach((user, i) => {
    if (codes[i] && confirmations[i] && confirmations[i].email) user.email = String(confirmations[i].email)
  })
}

// Split a list of emails separated by commas, spaces or newlines.
function parseEmails (str) {
  return String(str || '').split(/[\s,]+/).map(email => email.trim().toLowerCase()).filter(Boolean)
}

// Get the saved global blocklist, as a list of emails.
// Version 0.12 saved an array: MongoDB kept it as one, and PostgreSQL turned it into
// text like {"a@example.com","b@example.com"}.
async function getBlocklist () {
  let blocklist = await db.get(BLOCKLIST_KEY)

  if (Array.isArray(blocklist)) blocklist = blocklist.join('\n')

  const pgArray = /^\{(.*)\}$/s.exec(blocklist || '')
  if (pgArray) blocklist = pgArray[1].replace(/"/g, '')

  return parseEmails(blocklist)
}

// Check a topic id. Local topics have a number, and topics from other servers have a UUID.
// Returns 0 for anything else.
function cleanTid (tid) {
  tid = String(tid)

  if (/^\d+$/.test(tid)) return parseInt(tid, 10)

  return validator.isUUID(tid) ? tid : 0
}

// Whether a topic or its first post is deleted. Moderators can still see those, but the people
// who'd get the newsletter can't. Scheduled topics also count as deleted until they're published.
function isDeleted (topic, post) {
  return !!topic.deleted || !!post.deleted
}

// Make a subject safe for an email header: one line, and not too long.
// An emoji is two characters, so the cut can leave half of one at the end.
function cleanSubject (subject) {
  return String(subject || '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, MAX_SUBJECT_LENGTH).replace(/[\uD800-\uDBFF]$/, '')
}

// Whether a user's settings allow newsletters. Users are subscribed until they opt out.
// On MongoDB and PostgreSQL, version 0.12 could save null here, even over an opt-out, and then
// didn't send to that user. Keep it that way, so nobody who opted out gets newsletters again.
function isSubscribed (settings) {
  if (!settings || settings.pluginNewsletterSub === undefined) return true

  return parseInt(settings.pluginNewsletterSub, 10) === 1
}

// Only fill in {username} in the text of content written by non-administrators.
// Inside a tag, such as a link or image address, it would give each recipient
// their own address, so the sender could see who opened the newsletter and from where.
// The content has been through the post sanitizer, so a ">" inside an attribute is escaped
// and every "<...>" here is a whole tag.
function keepPlaceholdersOutOfTags (html) {
  return html.replace(/<[^>]*>/g, tag => tag.split('{username}').join('&#123;username&#125;'))
}

// Make a username safe to insert into the newsletter html.
function escapeUsername (username) {
  return validator.escape(String(username)).replace(/\[/g, '&#91;').replace(/\]/g, '&#93;')
}

// Newsletter templates.
// plugin-newsletter:templates        Sorted set of template ids, scored by creation time.
// plugin-newsletter:templates:<id>   The template's name and html content, and when it was last saved.
// The content wraps the newsletter, which replaces {body}.
const TEMPLATES_KEY = 'plugin-newsletter:templates'

async function getTemplates () {
  const ids = await db.getSortedSetRange(TEMPLATES_KEY, 0, -1)
  const templates = await db.getObjects(ids.map(id => `${TEMPLATES_KEY}:${id}`))

  return templates.filter(Boolean)
}

async function getTemplate (id) {
  id = parseInt(id, 10)
  const template = id && await db.getObject(`${TEMPLATES_KEY}:${id}`)

  if (!template) throw new Error('[[newsletter:error.template-not-found]]')

  return template
}

function applyTemplate (content, body) {
  return content.split('{body}').join(body)
}

// Sent newsletter history.
// plugin-newsletter:history             Sorted set of newsletter ids, scored by send time.
// plugin-newsletter:history:<id>        The newsletter's subject, body, raw content, groups, sender, etc.
// plugin-newsletter:history:<id>:uids   Sorted set of the uids it was sent to.
const HISTORY_KEY = 'plugin-newsletter:history'

async function createHistory ({ uid, subject, body, content, raw, groups, override, tid, template }) {
  const id = await db.incrObjectField('global', 'nextNewsletterId')
  const timestamp = Date.now()

  await db.setObject(`${HISTORY_KEY}:${id}`, {
    id,
    uid,
    subject,
    body,
    content,
    raw,
    groups: JSON.stringify(groups),
    override: override ? 1 : 0,
    tid: tid || 0,
    template: template || 0,
    recipientCount: 0,
    failedCount: 0,
    timestamp,
  })
  await db.sortedSetAdd(HISTORY_KEY, timestamp, id)

  return id
}

// Add the users a newsletter was just sent to, and the total numbers so far.
async function updateHistory (id, { sent, count, failed }) {
  const timestamp = Date.now()

  await Promise.all([
    db.setObject(`${HISTORY_KEY}:${id}`, { recipientCount: count, failedCount: failed }),
    sent.length && db.sortedSetAdd(`${HISTORY_KEY}:${id}:uids`, sent.map(() => timestamp), sent),
  ])
}

// Get a page of the history, newest first, without the bodies.
async function getHistory (start, stop) {
  const ids = await db.getSortedSetRevRange(HISTORY_KEY, start, stop)
  const fields = ['id', 'uid', 'subject', 'raw', 'groups', 'override', 'tid', 'recipientCount', 'failedCount', 'timestamp']
  const newsletters = (await db.getObjectsFields(ids.map(id => `${HISTORY_KEY}:${id}`), fields)).filter(Boolean)

  const uids = [...new Set(newsletters.map(n => n.uid))]
  const tids = [...new Set(newsletters.map(n => n.tid).filter(tid => cleanTid(tid)))]

  const [users, topics] = await Promise.all([
    User.getUsersFields(uids, ['uid', 'username', 'userslug']),
    Topics.getTopicsFields(tids, ['tid', 'slug']),
  ])

  return newsletters.map(newsletter => {
    let groups

    try {
      groups = JSON.parse(newsletter.groups)
    } catch (e) {
      groups = []
    }

    const sender = users.find(user => user && String(user.uid) === String(newsletter.uid))
    // Purged topics come back with 0 as their id, the same as newsletters that never had a topic.
    const topic = cleanTid(newsletter.tid) && topics.find(topic => topic && String(topic.tid) === String(newsletter.tid))

    const { raw, ...fields } = newsletter

    return {
      ...fields,
      // Can be posted as a topic if the raw content was saved and it has no topic.
      canPost: !!raw && !topic,
      groups: groups.join(', '),
      override: parseInt(newsletter.override, 10) === 1,
      recipientCount: parseInt(newsletter.recipientCount, 10) || 0,
      failedCount: parseInt(newsletter.failedCount, 10) || 0,
      sender: sender || null,
      topicUrl: topic && topic.slug ? `${nconf.get('relative_path')}/topic/${topic.slug}` : '',
      timestampISO: new Date(parseInt(newsletter.timestamp, 10)).toISOString(),
    }
  })
}

const isNewsletter = template => template === 'newsletter'

// Hook: filter:email.modify
// Use the subject exactly as the sender wrote it. Core runs the subject through the
// translator, which would turn [[...]] text from a topic title into other text.
// Core also adds a "[Forum Title] " prefix; leave it off if the sender asked for that.
// The test email in the ACP email settings uses this template too, but doesn't have prefixTitle.
exports.filterEmailModify = async (data) => {
  if (isNewsletter(data.template) && data._raw && data._raw.prefixTitle !== undefined) {
    const subject = String(data._raw.subject || '')

    data.subject = data._raw.prefixTitle ? `[${Meta.config.title}] ${subject}` : subject
  }

  return data
}

// Hook: filter:email.params
// Add the unsubscribe link and list headers.
exports.filterEmailParams = async (data) => {
  if (isNewsletter(data.template)) {
    // People read newsletters long after they arrive, so this link never expires.
    const token = jwt.sign({
      template: data.template,
      uid: data.params.uid,
      type: 'newsletters',
    }, nconf.get('secret'), { algorithm: TOKEN_ALGORITHM })

    const unsubUrl = [nconf.get('url'), 'newsletters', 'unsubscribe', token].join('/')
    const hostname = new URL(nconf.get('url')).hostname

    data.params.headers = {
      'List-Id': '<' + [data.template, data.params.uid, hostname].join('.') + '>',
      'List-Unsubscribe': '<' + unsubUrl + '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      ...data.params.headers,
    }

    data.params.unsubUrl = unsubUrl
  }

  return data
}

// Whether the user may send newsletters.
async function canSend (uid) {
  if (!(parseInt(uid, 10) > 0)) return false
  if (!await Privileges.global.can(PRIVILEGE, uid)) return false

  // Before NodeBB 4.17, banned users keep privileges that were given to them by name.
  return !await User.bans.isBanned(uid)
}

// Make links and images that start with "/" absolute, for use in emails.
// Skips protocol-relative urls like "//example.com", and text outside of tags.
function absolutizeUrls (html) {
  const { origin } = new URL(nconf.get('url'))

  return html.replace(/<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi, tag => tag
    .replace(/(\s(?:href|src|background)\s*=\s*["']?)\/(?!\/)/gi, `$1${origin}/`)
    .replace(/(\burl\(\s*(?:["']|&quot;)?)\/(?!\/)/gi, `$1${origin}/`))
}

// Get html ready to be sent as an email.
function prepareForEmail (html) {
  return fitImages(linkEmbeds(absolutizeUrls(String(html))))
}

// Mail clients leave out embedded videos and pages, so link to them instead.
function linkEmbeds (html) {
  return html.replace(/<(iframe|video|audio)\b.*?<\/\1\s*>/gis, embed => {
    const src = /\ssrc\s*=\s*["']((?:https?:)?\/\/[^"'<>]+)["']/i.exec(embed)
    if (!src) return ''

    // Link to the normal page of a video. The address of the embedded player only works inside another page.
    // Playlists and live channels have no such page, so those keep their address.
    const url = src[1]
      .replace(/^\/\//, 'https://')
      .replace(/^https?:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/(?!videoseries|live_stream)([\w-]+).*$/i, 'https://www.youtube.com/watch?v=$1')
      .replace(/^https?:\/\/player\.vimeo\.com\/video\/(\d+).*$/i, 'https://vimeo.com/$1')

    return `<a href="${url}">${url}</a>`
  })
}

// Keep images in posts from being wider than the email. The forum has a stylesheet for this, but emails don't.
function fitImages (html) {
  return html.replace(/<img\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi, tag => {
    if (!/\sclass\s*=\s*["'][^"']*\b(?:img-fluid|img-thumbnail|card-img-top)\b/i.test(tag) || /max-width/i.test(tag)) return tag

    // The image's own style goes last, so it wins.
    const style = 'max-width: 100%; height: auto;'
    const hasStyle = /\sstyle\s*=\s*["']/i

    return hasStyle.test(tag) ? tag.replace(hasStyle, `$&${style} `) : tag.replace(/^<img/i, `$& style="${style}"`)
  })
}

// Hook: static:privileges.global.init
// Add the "Send newsletters" global privilege.
exports.addGlobalPrivilege = async ({ privileges }) => {
  privileges.set(PRIVILEGE, { label: '[[newsletter:privilege.send]]', type: 'other' })
}

// Hook: filter:topic.thread_tools
// Add "Send as Newsletter" to the topic tools for users who can send newsletters.
exports.filterTopicThreadTools = async (data) => {
  if (await canSend(data.uid)) {
    data.tools.push({
      class: 'newsletter-topic-send',
      title: '[[newsletter:send.as.newsletter]]',
      icon: 'fa-newspaper-o',
    })
  }

  return data
}

// Hook: filter:composer.build
// Add "Send as Newsletter" to the submit menu of the full page composer, at /compose.
// The usual composer is made in the browser, so topic.js adds it there.
exports.filterComposerBuild = async (data) => {
  const { req, templateData } = data || {}

  if (templateData && templateData.action === 'topics.post' && await canSend(req.uid)) {
    templateData.submitOptions = (templateData.submitOptions || []).concat({
      action: 'newsletter',
      text: '[[newsletter:send.as.newsletter]]',
      icon: 'fa fa-fw fa-newspaper-o',
    })
  }

  return data
}

// Hook: filter:admin.header.build
exports.adminHeader = async (customHeader) => {
  customHeader.plugins.push({
    route: '/plugins/newsletter',
    icon: 'fa-newspaper-o',
    name: 'Newsletter',
  })

  return customHeader
}

// Hook: filter:user.customSettings
// Add the newsletter switch to the user settings page.
exports.filterUserCustomSettings = async (data) => {
  const checked = isSubscribed(data.settings)

  // data.settings belongs to the user on the page, and data.uid is whoever is looking at it.
  const { userLang: lang } = await User.getSettings(data.uid)

  // The theme shows the content as it is, and older versions the title too, so translate both here.
  const [title, content] = await Promise.all([
    translator.translate('[[newsletter:sub-setting]]', lang),
    translator.translate(`
    <div class="form-check form-switch">
      <input class="form-check-input" type="checkbox" role="switch" id="pluginNewsletterSub" data-property="pluginNewsletterSub"${checked ? ' checked' : ''}>
      <label class="form-check-label text-sm" for="pluginNewsletterSub">[[newsletter:sub]]</label>
      <a name="newsletter"></a>
    </div>`, lang),
  ])

  data.customSettings.push({ title, content })

  return data
}

// Hook: filter:user.getSettings
// Users are subscribed until they opt out.
exports.filterUserGetSettings = async (data) => {
  data.settings.pluginNewsletterSub = isSubscribed(data.settings) ? '1' : '0'

  return data
}

// Hook: filter:user.saveSettings
// The setting comes from the settings page in data.data. Core saves whatever is in data.settings.
exports.filterSaveSettings = async (hookData) => {
  const value = hookData.data && hookData.data.pluginNewsletterSub

  if (value !== undefined && value !== null && value !== '') {
    hookData.settings.pluginNewsletterSub = value === true || parseInt(value, 10) === 1 ? 1 : 0
  }

  return hookData
}

function verifyToken (token) {
  return new Promise((resolve, reject) => {
    // Old newsletters had links that expired after 30 days. Let them through anyway, unsubscribing is harmless.
    jwt.verify(token, nconf.get('secret'), { algorithms: [TOKEN_ALGORITHM], ignoreExpiration: true }, (err, payload) => err ? reject(err) : resolve(payload))
  })
}

// Check an unsubscribe token, and unsubscribe its user.
async function doUnsubscribe (token) {
  const payload = await verifyToken(token)
  const uid = payload && parseInt(payload.uid, 10)

  // Only accept newsletter tokens, not core's digest or notification tokens.
  if (!payload || payload.type !== 'newsletters' || !isNewsletter(payload.template) || !(uid > 0)) {
    throw new Error('invalid token')
  }

  if (!await User.exists(uid)) throw new Error('[[error:no-user]]')

  await db.setObjectField(`user:${uid}:settings`, 'pluginNewsletterSub', 0)
}

// GET /newsletters/unsubscribe/:token
async function unsubscribe (req, res) {
  // Ignore HEAD requests from link checkers and previews.
  if (req.method === 'HEAD') return res.sendStatus(204)

  try {
    await doUnsubscribe(req.params.token)
    res.render('unsubscribe', { payload: { template: 'newsletter' } })
  } catch (err) {
    res.render('unsubscribe', { error: err.message })
  }
}

// POST /newsletters/unsubscribe/:token (RFC 8058 one-click unsubscribe)
async function unsubscribePost (req, res) {
  try {
    await doUnsubscribe(req.params.token)
    res.sendStatus(200)
  } catch (err) {
    res.sendStatus(403)
  }
}
