// nodebb-plugin-newsletter
// index

/* eslint-disable comma-dangle */

// Import base modules.
const { db, Emailer, User, Meta, Posts, Topics, SocketAdmin, winston, nconf, path, jwt, url, util } = require('./nodebb.js')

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
  async function getGroups () {
    let groups = await db.getSortedSetRevRange('groups:createtime', 0, -1)

    groups = groups.filter(group => group.slice(0, 3) !== 'cid' && group !== 'administrators' && group !== 'registered-users')

    groups = groups.map(group => ({
      name: group
    }))

    return groups
  }

  // Render admin page.
  async function render (req, res) {
    const [groups, newsletters] = await Promise.all([
      getGroups(),
      getHistory(0, 49),
    ])

    res.render('admin/plugins/newsletter', {
      title: '[[newsletter:acp.title]]',
      groups,
      newsletters,
    })
  }

  router.get('/admin/plugins/newsletter', middleware.admin.buildHeader, render)
  router.get('/api/admin/plugins/newsletter', render)

  router.get('/newsletters/unsubscribe/:token', unsubscribe)

  SocketAdmin.Newsletter = {}

  // The user clicked send on the Newsletter page.
  SocketAdmin.Newsletter.send = async (socket, data) => {
    let { subject, body, groups, override, blocklist, prefixTitle, tid } = data
    let count = 0
    let sets
    let topicUrl

    // Newsletter was sent from an existing topic.
    if (tid) {
      const topic = await Topics.getTopicFields(tid, ['tid', 'slug'])
      if (!topic || !topic.tid) throw new Error('[[error:no-topic]]')

      topicUrl = `${nconf.get('url')}/topic/${topic.slug}`
    }

    // Set the blocklist value.
    if (blocklist.length) db.set('plugin-newsletter:blocklist', blocklist)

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
        body: body.replace('{username}', username),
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
      tid,
      recipients: users.map(user => user.uid),
    })

    return { id, count }
  }

  // Get a sent newsletter from the history, including its body.
  SocketAdmin.Newsletter.getHistoryItem = async (socket, data) => {
    const id = data && parseInt(data.id, 10)
    const newsletter = id && await db.getObject(`${HISTORY_KEY}:${id}`)

    if (!newsletter) throw new Error('[[newsletter:error.not-found]]')

    return newsletter
  }

  // Get the title and parsed first post of a topic, for sending as a newsletter.
  SocketAdmin.Newsletter.getTopic = async (socket, data) => {
    const tid = data && parseInt(data.tid, 10)
    const topic = tid && await Topics.getTopicFields(tid, ['tid', 'title', 'mainPid', 'newsletterSent'])

    if (!topic || !topic.tid) throw new Error('[[error:no-topic]]')

    const post = await Posts.getPostData(topic.mainPid)
    if (!post) throw new Error('[[error:no-post]]')

    await Posts.parsePost(post)

    return {
      tid: topic.tid,
      title: topic.title,
      content: post.content,
      newsletterSent: parseInt(topic.newsletterSent, 10) || null,
    }
  }

  // Get groups list for in-topic sending.
  SocketAdmin.Newsletter.getGroups = async (socket, data) => {
     return await getGroups()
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

// Sent newsletter history.
// plugin-newsletter:history             Sorted set of newsletter ids, scored by send time.
// plugin-newsletter:history:<id>        The newsletter's subject, body, groups, sender, etc.
// plugin-newsletter:history:<id>:uids   Sorted set of the uids it was sent to.
const HISTORY_KEY = 'plugin-newsletter:history'

async function saveHistory ({ uid, subject, body, groups, override, tid, recipients }) {
  const id = await db.incrObjectField('global', 'nextNewsletterId')
  const timestamp = Date.now()

  await Promise.all([
    db.setObject(`${HISTORY_KEY}:${id}`, {
      id,
      uid,
      subject,
      body,
      groups: JSON.stringify(groups),
      override: override ? 1 : 0,
      tid: tid || 0,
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
  const fields = ['id', 'uid', 'subject', 'groups', 'override', 'tid', 'recipientCount', 'timestamp']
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

    return {
      ...newsletter,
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

// Hook: filter:topic.thread_tools
// Add "Send as Newsletter" to the topic tools for administrators.
exports.filterTopicThreadTools = async (data) => {
  if (await User.isAdministrator(data.uid)) {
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

