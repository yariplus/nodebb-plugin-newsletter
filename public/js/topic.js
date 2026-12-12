// nodebb-plugin-newsletter
// Client script.

/* global $, socket, config, app, ajaxify */

$('document').ready(function () {
  async function translate (text) {
    let translator = await import('translator')
    return translator.translate(text)
  }

  function alertType (type, message) {
    require(['alerts'], function (alerts) {
      alerts[type](message)
    })
  }

  function escapeRegExp (str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  // Append the full origin to relative links and uploaded images/files.
  function absolutizeUrls (body) {
    const origin = window.location.origin
    const prefix = escapeRegExp(config.relative_path)

    // Skips protocol-relative urls like "//example.com".
    return body.replace(new RegExp(`((?:href|src)=")(${prefix}/)(?!/)`, 'gi'), `$1${origin}$2`)
  }

  // Whether the current user can send newsletters. Checked once per page load.
  let permissions
  function getPermissions () {
    if (!app.user.uid) return Promise.resolve({ canSend: false, isAdmin: false })

    permissions = permissions || socket.emit('plugins.newsletter.canSend').catch(() => {
      permissions = null
      return { canSend: false, isAdmin: false }
    })

    return permissions
  }

  // Open the send dialog for the given newsletter.
  // raw: The unparsed content, used when the sender is not an administrator.
  // tid: The topic the newsletter was taken from, if any.
  // sentAt: When that topic was last sent as a newsletter, if ever.
  async function openNewsletterModal ({ subject, body, raw, tid, sentAt }) {
    const [groups, templates, { isAdmin }] = await Promise.all([
      socket.emit('plugins.newsletter.getGroups'),
      socket.emit('plugins.newsletter.getTemplates'),
      getPermissions(),
    ])

    let [title, defaultSubject, sendLabel, cancelLabel] = await Promise.all([
      translate('[[newsletter:modal.title]]'),
      translate('[[newsletter:modal.default-subject]]'),
      translate('[[newsletter:modal.send]]'),
      translate('[[newsletter:modal.cancel]]'),
    ])

    subject = subject || defaultSubject
    body = absolutizeUrls(body)

    const sentDate = sentAt ? new Date(sentAt).toLocaleString() : ''

    require(['benchpress', 'bootbox'], async (benchpress, bootbox) => {
      let message = await benchpress.render('partials/newsletter-modal', { subject, body, groups, templates, sentAt, sentDate, isAdmin })
      message = await translate(message)

      bootbox.dialog({
        title,
        message,
        size: 'large',
        buttons: {
          send: {
            label: sendLabel,
            className: 'btn-success',
            callback: () => {
              let groups = getSelectedGroups()
              let override = isAdmin && $('#checkbox-override')[0].checked
              let blocklist = $blacklistCheck[0].checked ? $blacklist.val().split(/[\n, ]+/).filter(e => e).map(e => e.trim()) : []
              let prefixTitle = $('#checkbox-prefix-title')[0].checked
              let template = $template.val() || null

              if (!groups.length) {
                alertType('error', '[[newsletter:error.no-groups]]')
                return false
              }

              socket.emit('plugins.newsletter.send', { subject, body, raw, groups, override, blocklist, prefixTitle, tid, template }).then(({ count }) => {
                alertType('success', `[[newsletter:alert.sent-count, ${count}]]`)
              }, err => {
                alertType('error', err)
              })
            }
          },
          cancel: {
            label: cancelLabel,
            className: 'btn-default',
            callback: () => {}
          }
        }
      })

      let $everyone = $('#checkbox-everyone')
      let $custom = $('#custom-groups')
      let $blacklist = $('#newsletter-blacklist')
      let $blacklistCheck = $('#checkbox-blacklist')
      let $blacklistForm = $('#newsletter-blacklist-form')
      let $template = $('#newsletter-template')

      // Show the preview with the selected template applied.
      async function displayTemplate () {
        const template = templates.find(t => String(t.id) === $template.val())
        const previewBody = template ? template.content.split('{body}').join(body) : body

        let html = await benchpress.render('emails/newsletter', { body: previewBody })
        html = await translate(html)

        $('#newsletter-preview-body').html(html)
      }

      // Fade custom groups on page load or 'everyone' toggle.
      function displayCustomGroups () {
        if ($everyone[0].checked) {
          $custom.fadeOut()
        } else {
          $custom.fadeIn()
        }
      }

      // Fade blacklist on option toggle.
      function displayBlacklist () {
        if ($blacklistCheck[0].checked) {
          $blacklistForm.fadeIn()
        } else {
          $blacklistForm.fadeOut()
        }
      }

      // Get the names of all selected groups.
      function getSelectedGroups () {
        let groups = []

        $('.nl-group').each((i, el) => {
          if (el.checked) {
            groups.push(el.id.split('checkbox-')[1])
          }
        })

        return groups
      }

      $everyone.on('change', displayCustomGroups)
      // Load the saved blocklist. It is only available to administrators.
      if (isAdmin) {
        socket.emit('admin.Newsletter.getBlocklist', {}, (err, blocklist) => {
          if (!err && blocklist) $blacklist.val(blocklist)
        })
      }

      $blacklistCheck.on('change', displayBlacklist)
      $template.on('change', displayTemplate)
    })
  }

  // Send from the composer, using the unsaved title and content.
  async function addComposerDropdownItem (postUuid) {
    const $composer = $('.composer[data-uuid="' + postUuid + '"]')
    const $container = $composer.find('.action-bar .dropdown-menu')

    if (!$container.length || $container.find('.newsletter-composer-send').length) return

    let translated = await translate('[[newsletter:send.as.newsletter]]')
    let item = $('<li><a class="dropdown-item newsletter-composer-send" href="#"><i class="fa fa-fw fa-newspaper-o"></i> ' + translated + '</a></li>')

    item.on('click', async (e) => {
      e.preventDefault()

      const subject = $composer.find('.title').val()
      const raw = $composer.find('textarea').val()
      const body = await socket.emit('plugins.composer.renderPreview', raw)

      openNewsletterModal({ subject, body, raw })
    })

    $container.append(item)
  }

  $(window).on('action:composer.loaded', async function (ev, data) {
    // Return early if it is a reply and not a new topic
    if (data.hasOwnProperty('composerData') && !data.composerData.isMain) return

    const { canSend } = await getPermissions()
    if (!canSend) return

    addComposerDropdownItem(data.post_uuid)
  })

  // Send from an existing topic, using its title and first post.
  // The menu item is added to the topic tools by the filter:topic.thread_tools hook.
  $(document).on('click', '.newsletter-topic-send', async function (e) {
    e.preventDefault()

    const tid = ajaxify.data.tid
    if (!tid) return

    try {
      const { title, content, newsletterSent } = await socket.emit('plugins.newsletter.getTopic', { tid })
      openNewsletterModal({ subject: title, body: content, tid, sentAt: newsletterSent })
    } catch (err) {
      alertType('error', err)
    }
  })
})
