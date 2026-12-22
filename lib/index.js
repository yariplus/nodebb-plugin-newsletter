// nodebb-plugin-newsletter
// index

/* eslint-disable comma-dangle */

// Import base modules.
const { batch, db, Emailer, User, Groups, Meta, Pagination, Plugins, Posts, Privileges, routeHelpers, Topics, translator, SocketAdmin, SocketPlugins, winston, nconf, jwt, validator } = require('./nodebb.js')

// Sent newsletters shown per page of the ACP history.
const HISTORY_PER_PAGE = 20

// Global privilege for sending newsletters. Administrators always have it.
const PRIVILEGE = 'newsletter:send'

// Emails sent at the same time while sending a newsletter.
const SEND_BATCH_SIZE = 25

// The saved global email blocklist, applied to every newsletter.
const BLOCKLIST_KEY = 'plugin-newsletter:blocklist'

// Groups that aren't offered as recipients.
// Administrators are listed separately, and banned or unverified users never receive newsletters.
const EXCLUDED_GROUPS = ['administrators', 'registered-users', 'banned-users', 'unverified-users']

// Longest subject accepted, in characters.
const MAX_SUBJECT_LENGTH = 255

// Signing algorithm for unsubscribe tokens. Verification only accepts this one.
const TOKEN_ALGORITHM = 'HS256'

// Users who are sending a newsletter right now. One send per user at a time.
const sending = new Set()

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
    return await Plugins.hooks.fire('filter:parse.raw', String(raw))
  }

  // Get the title and parsed first post of a topic.
  async function getTopicContent (tid, uid) {
    tid = cleanTid(tid)
    const topic = tid && await Topics.getTopicFields(tid, ['tid', 'title', 'slug', 'mainPid', 'newsletterSent'])

    if (!topic || !topic.tid) throw new Error('[[error:no-topic]]')
    if (!await Privileges.topics.canRead(tid, uid)) throw new Error('[[error:no-privileges]]')

    const post = await Posts.getPostData(topic.mainPid)
    if (!post) throw new Error('[[error:no-post]]')

    const raw = post.content

    await Posts.parsePost(post)

    return { topic, raw, content: absolutizeUrls(post.content) }
  }

  // Render admin page.
  async function render (req, res) {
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
    let sets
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
      body = absolutizeUrls(await parseRaw(raw))
    }

    if (typeof body !== 'string') throw new Error('[[error:invalid-data]]')

    if (!isAdmin) body = keepPlaceholdersOutOfTags(body)

    // The newsletter before a template is applied, so it can be edited and re-sent later.
    const content = body

    // Wrap the body in the selected template.
    const templateId = parseInt(template, 10) || 0
    if (templateId) {
      const { content: templateContent } = await getTemplate(templateId)
      body = applyTemplate(templateContent, body)
    }

    if (!isAdmin) {
      // Only administrators can override user subscription settings.
      if (override) throw new Error('[[error:no-privileges]]')

      // Only allow groups the user can see in the send dialog.
      const allowed = (await getGroups(false)).map(group => group.name).concat(['everyone', 'administrators'])
      if (groups.some(group => allowed.indexOf(group) === -1)) throw new Error('[[error:no-privileges]]')
    }

    // The saved global blocklist always applies. The sender may add more addresses for this newsletter.
    const blocked = new Set((await getBlocklist()).concat(parseEmails(blocklist.join('\n'))))

    log.info(`UID ${socket.uid} is attempting to send a newsletter.`)

    // Map group names to sets.
    if (groups.indexOf('everyone') !== -1) {
      sets = ['users:joindate']
      groups = ['everyone']
    } else {
      sets = groups.map(name => `group:${name}:members`)
    }

    if (!groups.length) throw new Error('[[newsletter:error.no-groups]]')

    log.info(`Sending newsletter to groups: "${groups}"`)

    // Get the sets uids.
    const uids = (await db.getSortedSetUnion({ sets, start: 0, stop: -1 })).filter(uid => parseInt(uid, 10) > 0)

    let [users, settings] = await Promise.all([
      User.getUsersFields(uids, ['uid', 'email', 'username', 'userslug', 'banned', 'email:confirmed']),
      User.getMultipleUserSettings(uids),
    ])

    // Core skips users without a confirmed email, unless this is turned on.
    const includeUnverified = !!Meta.config.includeUnverifiedEmails

    users = users.filter((user, i) => {
      if (!user || !user.uid || !user.email || !user.username) {
        log.verbose(`UID ${user && user.uid} has no email or username, skipping...`)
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

    // Get the site Title.
    const title = await Meta.configs.get('title')

    log.info(`Sending to ${users.length} user(s)...`)

    // Send the emails in batches. A failed email doesn't stop the rest.
    const recipients = []
    let failed = 0
    let firstError

    await batch.processArray(users, async (chunk) => {
      const results = await Promise.allSettled(chunk.map(async user => {
        const { uid, username, userslug } = user

        await Emailer.send('newsletter', uid, {
          subject,
          username,
          body: body.split('{username}').join(escapeUsername(username)),
          title,
          userslug,
          url: nconf.get('url'),
          override,
          prefixTitle: !!prefixTitle,
          topicUrl,
        })
      }))

      results.forEach((result, i) => {
        if (result.status === 'fulfilled') {
          recipients.push(chunk[i].uid)
        } else {
          failed += 1
          firstError = firstError || result.reason
          log.warn(`Failed to send to UID ${chunk[i].uid}: ${result.reason && result.reason.message}`)
        }
      })
    }, { batch: SEND_BATCH_SIZE })

    // Nothing went out (email probably isn't set up), so leave it out of the history.
    if (failed && !recipients.length) throw firstError

    log.info(`Sent newsletter to ${recipients.length} user(s)${failed ? `, ${failed} failed` : ''}.`)

    // Remember the topic was sent, so the dialog warns before sending it again.
    if (tid) await Topics.setTopicField(tid, 'newsletterSent', Date.now())

    // Record the newsletter in the history.
    const id = await saveHistory({
      uid: socket.uid,
      subject,
      body,
      content,
      groups,
      override: !!override,
      raw: typeof raw === 'string' ? raw : '',
      tid,
      template: templateId,
      recipients,
      failed,
    })

    return { id, count: recipients.length, failed }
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
  SocketAdmin.Newsletter.saveTemplate = async (socket, data) => {
    if (!data || typeof data.name !== 'string' || typeof data.content !== 'string') throw new Error('[[error:invalid-data]]')

    const name = data.name.trim()
    if (!name) throw new Error('[[newsletter:error.template-name]]')
    if (data.content.indexOf('{body}') === -1) throw new Error('[[newsletter:error.template-body]]')

    let id = parseInt(data.id, 10)

    if (id) {
      await getTemplate(id)
    } else {
      id = await db.incrObjectField('global', 'nextNewsletterTemplateId')
      await db.sortedSetAdd(TEMPLATES_KEY, Date.now(), id)
    }

    await db.setObject(`${TEMPLATES_KEY}:${id}`, { id, name, content: data.content })

    return { id, name, content: data.content }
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

    // Only link the topic if it still exists.
    const tid = cleanTid(newsletter.tid)
    newsletter.tid = tid && await Topics.exists(tid) ? tid : 0

    return newsletter
  }

  // Post a sent newsletter as a new topic, from its raw content.
  SocketAdmin.Newsletter.postAsTopic = async (socket, data) => {
    const id = data && parseInt(data.id, 10)
    const cid = data && parseInt(data.cid, 10)
    if (!id || !cid) throw new Error('[[error:invalid-data]]')

    const newsletter = await db.getObject(`${HISTORY_KEY}:${id}`)
    if (!newsletter) throw new Error('[[newsletter:error.not-found]]')
    if (!newsletter.raw) throw new Error('[[newsletter:error.no-raw]]')

    const oldTid = cleanTid(newsletter.tid)
    if (oldTid && await Topics.exists(oldTid)) throw new Error('[[newsletter:error.already-posted]]')

    const { topicData } = await Topics.post({
      uid: socket.uid,
      cid,
      title: newsletter.subject,
      content: newsletter.raw,
    })

    // Link the newsletter and the new topic, and mark the topic as already sent.
    await Promise.all([
      db.setObjectField(`${HISTORY_KEY}:${id}`, 'tid', topicData.tid),
      Topics.setTopicField(topicData.tid, 'newsletterSent', parseInt(newsletter.timestamp, 10) || Date.now()),
    ])

    return { tid: topicData.tid, slug: topicData.slug }
  }

  // Get the saved global blocklist.
  SocketAdmin.Newsletter.getBlocklist = async () => {
    return (await getBlocklist()).join('\n')
  }

  // Save the global blocklist.
  SocketAdmin.Newsletter.saveBlocklist = async (socket, data) => {
    if (!data || typeof data.blocklist !== 'string') throw new Error('[[error:invalid-data]]')

    const emails = parseEmails(data.blocklist)

    if (emails.length) {
      await db.set(BLOCKLIST_KEY, emails.join('\n'))
    } else {
      await db.delete(BLOCKLIST_KEY)
    }

    return emails.join('\n')
  }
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

// Make a subject safe for an email header: one line, and not too long.
function cleanSubject (subject) {
  return String(subject || '').replace(/[\r\n\t\u2028\u2029]+/g, ' ').trim().slice(0, MAX_SUBJECT_LENGTH)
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
// plugin-newsletter:templates:<id>   The template's name and html content.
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

async function saveHistory ({ uid, subject, body, content, raw, groups, override, tid, template, recipients, failed }) {
  const id = await db.incrObjectField('global', 'nextNewsletterId')
  const timestamp = Date.now()

  await Promise.all([
    db.setObject(`${HISTORY_KEY}:${id}`, {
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
      recipientCount: recipients.length,
      failedCount: failed || 0,
      timestamp,
    }),
    db.sortedSetAdd(HISTORY_KEY, timestamp, id),
    recipients.length && db.sortedSetAdd(`${HISTORY_KEY}:${id}:uids`, recipients.map(() => timestamp), recipients),
  ])

  return id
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
    const topic = topics.find(topic => topic && String(topic.tid) === String(newsletter.tid))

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
exports.filterEmailModify = async (data) => {
  if (isNewsletter(data.template) && data._raw) {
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

  return await Privileges.global.can(PRIVILEGE, uid)
}

function escapeRegExp (str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Make relative links and uploaded images/files absolute, for use in emails.
function absolutizeUrls (body) {
  const origin = new URL(nconf.get('url')).origin
  const prefix = escapeRegExp(nconf.get('relative_path') || '')

  // Skips protocol-relative urls like "//example.com".
  return body.replace(new RegExp(`((?:href|src)=")(${prefix}/)(?!/)`, 'gi'), `$1${origin}$2`)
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

  // The theme doesn't translate this, so do it here.
  const content = await translator.translate(`
    <div class="form-check form-switch">
      <input class="form-check-input" type="checkbox" role="switch" id="pluginNewsletterSub" data-property="pluginNewsletterSub"${checked ? ' checked' : ''}>
      <label class="form-check-label text-sm" for="pluginNewsletterSub">[[newsletter:sub]]</label>
      <a name="newsletter"></a>
    </div>`, data.settings.userLang || Meta.config.defaultLang)

  data.customSettings.push({
    title: '[[newsletter:sub-setting]]',
    content,
  })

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
