// nodebb-plugin-newsletter
// index

/* eslint-disable comma-dangle */

// Import base modules.
const { db, Emailer, User, Groups, Meta, Pagination, Plugins, Posts, Privileges, Topics, SocketAdmin, SocketPlugins, winston, nconf, path, jwt, url, util } = require('./nodebb.js')

// Sent newsletters shown per page of the ACP history.
const HISTORY_PER_PAGE = 20

// Global privilege for sending newsletters. Administrators always have it.
const PRIVILEGE = 'newsletter:send'

// Dirty hack
let __prefixTitle = true

// Import emoji-extended active sets module.
let ex
try {
  ex = require(path.join(path.dirname(module.parent.filename), '../node_modules/nodebb-plugin-emoji-extended/lib/sets/active.js'))
} catch (e) {}

// Prettify log output.
const log = {
  info (msg) { winston.info(`[Newsletter] ${msg}`) },
  warn (msg) { winston.warn(`[Newsletter] ${msg}`) },
}

// Hook: static:app.load
exports.load = async data => {
  log.info('Initializing Newsletter...')

  const {app, router, middleware} = data

  // Get the names of all member groups.
  // Hidden groups are only included for administrators.
  async function getGroups (includeHidden = true) {
    let groups = await db.getSortedSetRevRange('groups:createtime', 0, -1)

    groups = groups.filter(group => group.slice(0, 3) !== 'cid' && group !== 'administrators' && group !== 'registered-users')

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
    tid = parseInt(tid, 10)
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

    const [groups, newsletters, templates] = await Promise.all([
      getGroups(),
      getHistory(start, start + HISTORY_PER_PAGE - 1),
      getTemplates(),
    ])

    res.render('admin/plugins/newsletter', {
      title: '[[newsletter:acp.title]]',
      groups,
      newsletters,
      templates,
      pagination: Pagination.create(page, pageCount, req.query),
    })
  }

  router.get('/admin/plugins/newsletter', middleware.admin.buildHeader, render)
  router.get('/api/admin/plugins/newsletter', render)

  router.get('/newsletters/unsubscribe/:token', unsubscribe)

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

    let { subject, body, raw, groups, override, blocklist, prefixTitle, tid, template } = data
    let count = 0
    let sets
    let topicUrl

    const isAdmin = await User.isAdministrator(socket.uid)

    groups = Array.isArray(groups) ? groups.map(String) : []
    blocklist = Array.isArray(blocklist) ? blocklist.map(String) : []
    subject = String(subject || '')

    // Newsletter was sent from an existing topic.
    if (tid) {
      const topicContent = await getTopicContent(tid, socket.uid)
      const { topic, content } = topicContent

      topicUrl = `${nconf.get('url')}/topic/${topic.slug}`

      // Keep the raw content for the history, unless an administrator edited it.
      if (!isAdmin || typeof raw !== 'string') raw = topicContent.raw

      // Only administrators may send content that differs from the topic.
      if (!isAdmin) body = content
    } else if (!isAdmin) {
      // Non-administrators can't send arbitrary html; render their raw content on the server.
      if (typeof raw !== 'string') throw new Error('[[error:invalid-data]]')
      body = absolutizeUrls(await parseRaw(raw))
    }

    if (typeof body !== 'string') throw new Error('[[error:invalid-data]]')

    // Wrap the body in the selected template.
    if (template) {
      const { content } = await getTemplate(template)
      body = applyTemplate(content, body)
    }

    if (!isAdmin) {
      // Only administrators can override user subscription settings.
      if (override) throw new Error('[[error:no-privileges]]')

      // Only allow groups the user can see in the send dialog.
      const allowed = (await getGroups(false)).map(group => group.name).concat(['everyone', 'administrators'])
      if (groups.some(group => allowed.indexOf(group) === -1)) throw new Error('[[error:no-privileges]]')
    }

    // Set the blocklist value. Only administrators may change the saved blocklist.
    if (isAdmin && blocklist.length) db.set('plugin-newsletter:blocklist', blocklist)

    log.info(`UID ${socket.uid} is attempting to send a newsletter.`)

    // Map group names to sets.
    if (groups.indexOf('everyone') !== -1) {
      sets = ['users:joindate']
      groups = 'everyone'
    } else {
      sets = groups.map(name => `group:${name}:members`)
    }

    if (!groups.length) throw new Error('No groups selected.')

    log.info(`Sending newsletter to groups: "${groups}"`)
    log.info(`Getting uids from sets: "${sets}"`)

    // Get the sets uids.
    let uids = await db.getSortedSetUnion({sets, start: 0, stop: -1})

    log.info(`Found uids: "${uids}"`)

    let [users, settings] = await Promise.all([
      User.getUsersFields(uids, ['uid', 'email', 'username', 'userslug', 'banned']),
      User.getMultipleUserSettings(uids)
    ])

    for (const i in users) users[i].subscribed = !!parseInt(settings[i].pluginNewsletterSub, 10)

    users = users.filter(user => {
      // Check for nulls and warn.
      if (!(!!user && user.uid !== void 0 && !!user.email && !!user.username)) {
        log.warn(`UID ${user.uid} has invalid user data, skipping...`)
        return false
      }

      let {uid, email, banned, subscribed} = user

      banned = parseInt(banned, 10) === 1

      // Skip banned users and warn.
      if (banned) {
        log.info(`UID ${uid} is banned, skipping...`)
        return false
      } else

      // Skip unsubscribed users.
      if (!subscribed && !override) {
        log.info(`UID ${uid} is unsubscribed, skipping...`)
        return false
      } else 

      // Skip blocklisted emails.
      if (blocklist.indexOf(email) !== -1) {
        log.info(`UID ${uid} (${email}) is blocklisted, skipping...`)
        return false
      } else {

        return true
      }
    })

    count = users ? users.length : 0

    // Get the site Title.
    let title = await Meta.configs.get('title')

    // TODO: Fix this to actually work properly.
    __prefixTitle = prefixTitle

    log.info(`Sending to users: "${count}"`)

    // Send the emails.
    await Promise.all(users.map(async user => {
      let {uid, username, userslug} = user

      // Email options.
      const options = {
        subject,
        username,
        body: body.split('{username}').join(username),
        title,
        userslug,
        url: nconf.get('url'),
        override,
        topicUrl,
      }

      await Emailer.send('newsletter', uid, options)
    }))

    log.info(`Successfully sent newsletter to ${count} user(s)!`)

    // Mark the topic as sent, so it isn't accidentally sent twice.
    if (tid) await Topics.setTopicField(tid, 'newsletterSent', Date.now())

    // Record the newsletter in the history.
    const id = await saveHistory({
      uid: socket.uid,
      subject,
      body,
      groups: Array.isArray(groups) ? groups : [groups],
      override: !!override,
      raw: typeof raw === 'string' ? raw : '',
      tid,
      template: template ? parseInt(template, 10) : 0,
      recipients: users.map(user => user.uid),
    })

    return { id, count }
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
    const tid = parseInt(newsletter.tid, 10)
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

    const oldTid = parseInt(newsletter.tid, 10)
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

  // Import emoji-extended sets.
  SocketAdmin.Newsletter.getSmileys = (socket, data, callback) => {
    if (!ex || !ex.sets.length) return callback(null, [[]])

    let smileys = []

    ex.sets.forEach(set => {
      let sSet = []
      let sPath = ex.urls[set.id][0]
      let sExt = ex.urls[set.id][2]

      set.list.forEach(img => {
        let url = sPath + img.file + sExt
        let title = img.id

        sSet.push({url, title})
      })

      smileys.push(sSet)
    })

    callback(null, smileys)
  }

  SocketAdmin.Newsletter.getBlocklist = (socket, data, next) => {
    db.get('plugin-newsletter:blocklist', next)
  }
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

async function saveHistory ({ uid, subject, body, raw, groups, override, tid, template, recipients }) {
  const id = await db.incrObjectField('global', 'nextNewsletterId')
  const timestamp = Date.now()

  await Promise.all([
    db.setObject(`${HISTORY_KEY}:${id}`, {
      id,
      uid,
      subject,
      body,
      raw,
      groups: JSON.stringify(groups),
      override: override ? 1 : 0,
      tid: tid || 0,
      template: template || 0,
      recipientCount: recipients.length,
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
  const fields = ['id', 'uid', 'subject', 'raw', 'groups', 'override', 'tid', 'recipientCount', 'timestamp']
  const newsletters = (await db.getObjectsFields(ids.map(id => `${HISTORY_KEY}:${id}`), fields)).filter(Boolean)

  const uids = [...new Set(newsletters.map(n => n.uid))]
  const tids = [...new Set(newsletters.map(n => n.tid).filter(tid => parseInt(tid, 10)))]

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
      sender: sender || null,
      topicUrl: topic && topic.slug ? `${nconf.get('relative_path')}/topic/${topic.slug}` : '',
      timestampISO: new Date(parseInt(newsletter.timestamp, 10)).toISOString(),
    }
  })
}

exports.filterEmailModify = (data, next) => {
  if ((data.template === 'newsletter' || data.template === 'newsletter_plaintext')) {
    // A stupid hack.
    if (!__prefixTitle) data.subject = data.subject.replace(`[${Meta.config.title}] `, '')
  }

  return next(null, data)
}

exports.filterEmailParams = (data, next) => {
  if ((data.template === 'newsletter' || data.template === 'newsletter_plaintext')) {
    let payload = {
      template: data.template,
      uid: data.params.uid,
      type: 'newsletters',
    }

    payload = jwt.sign(payload, nconf.get('secret'), {
      expiresIn: '30d',
    })

    const unsubUrl = [nconf.get('url'), 'newsletters', 'unsubscribe', payload].join('/')

    const getHostname = () => {
      const configUrl = nconf.get('url')
      const parsed = url.parse(configUrl)
      return parsed.hostname
    }

    data.params.headers = {
      'List-Id': '<' + [data.template, data.params.uid, getHostname()].join('.') + '>',
      'List-Unsubscribe': '<' + unsubUrl + '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      ...data.params.headers,
    }

    data.params.unsubUrl = unsubUrl
  }

  return next(null, data)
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

exports.adminHeader = (customHeader, callback) => {
  customHeader.plugins.push({
    route: '/plugins/newsletter',
    icon: 'fa-newspaper-o ',
    name: 'Newsletter'
  })

  callback(null, customHeader)
}

exports.filterUserCustomSettings = (data, next) => {
  // {settings: results.settings, customSettings: [], uid: req.uid}
  data.settings.pluginNewsletterSub = data.settings.pluginNewsletterSub !== void 0 ? parseInt(data.settings.pluginNewsletterSub, 10) === 1 : true

  data.customSettings.push({
    title: '[[newsletter:sub-setting]]',
    content: `
        <div class="checkbox">
            <label class="form-check-label">
                <input class="form-check-input" type="checkbox" data-property="pluginNewsletterSub"${data.settings.pluginNewsletterSub ? ' checked' : ''}>
                <i class="input-helper"></i>
                [[newsletter:sub]]
                <a name="newsletter"></a>
            </label>
        </div>`
  })

  next(null, data)
}

exports.filterUserGetSettings = (data, next) => {
  if (data.settings.pluginNewsletterSub === void 0) data.settings.pluginNewsletterSub = '1'

  next(null, data)
}

exports.filterSaveSettings = async (data) => {
  await db.setObjectField(`user:${data.uid}:settings`, 'pluginNewsletterSub', data.settings.pluginNewsletterSub)
  return data;
}

const jwtVerifyAsync = util.promisify(function (token, callback) {
  jwt.verify(token, nconf.get('secret'), (err, payload) => callback(err, payload))
})

const unsubscribe = async (req, res) => {
	let payload

	try {
		payload = await jwtVerifyAsync(req.params.token)
		if (!payload) {
			return
		}
	} catch (err) {
		throw new Error(err)
	}

	try {
		await db.setObjectField(`user:${payload.uid}:settings`, 'pluginNewsletterSub', 0)
		res.render('unsubscribe', { payload })
	} catch (err) {
		throw new Error(err)
	}
}

