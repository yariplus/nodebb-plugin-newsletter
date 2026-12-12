// nodebb-plugin-newsletter
// Send dialog, shared by the forum (composer and topic tools) and the ACP (history re-send).

/* global define, $, socket, config, app */

define('newsletter-send', [
  'benchpress',
  'bootbox',
  'translator',
  'alerts',
], (benchpress, bootbox, translator, alerts) => {
  const Send = {}

  function translate (text) {
    return translator.translate(text)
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
  Send.getPermissions = () => {
    if (!app.user.uid) return Promise.resolve({ canSend: false, isAdmin: false })

    permissions = permissions || socket.emit('plugins.newsletter.canSend').catch(() => {
      permissions = null
      return { canSend: false, isAdmin: false }
    })

    return permissions
  }

  // Open the send dialog for the given newsletter.
  // body: The rendered html.
  // raw: The unparsed content, used when the sender is not an administrator.
  // tid: The topic the newsletter was taken from, if any.
  // sentAt: When that topic was last sent as a newsletter, if ever.
  // editable: Show subject and content fields. The content is edited as raw markdown when
  //   raw is given, otherwise as html (administrators only).
  // onSent: Called with the send result after a successful send.
  Send.open = async ({ subject, body, raw, tid, sentAt, editable, onSent }) => {
    const [groups, templates, { isAdmin }] = await Promise.all([
      socket.emit('plugins.newsletter.getGroups'),
      socket.emit('plugins.newsletter.getTemplates'),
      Send.getPermissions(),
    ])

    const [title, defaultSubject, sendLabel, cancelLabel] = await Promise.all([
      translate('[[newsletter:modal.title]]'),
      translate('[[newsletter:modal.default-subject]]'),
      translate('[[newsletter:modal.send]]'),
      translate('[[newsletter:modal.cancel]]'),
    ])

    subject = subject || defaultSubject
    body = absolutizeUrls(body || '')

    const isHtml = editable && typeof raw !== 'string'
    const sentDate = sentAt ? new Date(sentAt).toLocaleString() : ''

    let message = await benchpress.render('partials/newsletter-modal', { subject, body, groups, templates, sentAt, sentDate, isAdmin, editable, isHtml })
    message = await translate(message)

    const dialog = bootbox.dialog({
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
              alerts.error('[[newsletter:error.no-groups]]')
              return false
            }

            if (editable) subject = $subject.val() || defaultSubject

            // Wait for the preview of the latest edit to be rendered.
            rendering.then(() => socket.emit('plugins.newsletter.send', { subject, body, raw, groups, override, blocklist, prefixTitle, tid, template })).then((result) => {
              alerts.success(`[[newsletter:alert.sent-count, ${result.count}]]`)
              if (typeof onSent === 'function') onSent(result)
            }, err => {
              alerts.error(err)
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

    const $everyone = dialog.find('#checkbox-everyone')
    const $custom = dialog.find('#custom-groups')
    const $blacklist = dialog.find('#newsletter-blacklist')
    const $blacklistCheck = dialog.find('#checkbox-blacklist')
    const $blacklistForm = dialog.find('#newsletter-blacklist-form')
    const $template = dialog.find('#newsletter-template')
    const $subject = dialog.find('#newsletter-subject')
    const $content = dialog.find('#newsletter-content')

    let rendering = Promise.resolve()

    // Show the preview with the selected template applied.
    async function displayPreview () {
      const template = templates.find(t => String(t.id) === $template.val())
      const previewBody = template ? template.content.split('{body}').join(body) : body

      let html = await benchpress.render('emails/newsletter', { body: previewBody })
      html = await translate(html)

      dialog.find('#newsletter-preview-body').html(html)
    }

    // Re-render the body after the content is edited.
    let renderTimeout
    function onContentInput () {
      clearTimeout(renderTimeout)

      rendering = new Promise(resolve => {
        renderTimeout = setTimeout(async () => {
          try {
            if (isHtml) {
              body = $content.val()
            } else {
              raw = $content.val()
              body = absolutizeUrls(await socket.emit('plugins.composer.renderPreview', raw))
            }

            await displayPreview()
          } catch (err) {
            alerts.error(err)
          }

          resolve()
        }, 300)
      })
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

      dialog.find('.nl-group').each((i, el) => {
        if (el.checked) {
          groups.push(el.id.split('checkbox-')[1])
        }
      })

      return groups
    }

    // Load the saved blocklist. It is only available to administrators.
    if (isAdmin) {
      socket.emit('admin.Newsletter.getBlocklist', {}, (err, blocklist) => {
        if (!err && blocklist) $blacklist.val(blocklist)
      })
    }

    if (editable) {
      // Set as values, so placeholders like {username} are kept as typed.
      $content.val(isHtml ? body : raw)
      $content.on('input', onContentInput)
      $subject.on('input', () => dialog.find('#newsletter-preview-subject').text($subject.val()))
    }

    $everyone.on('change', displayCustomGroups)
    $blacklistCheck.on('change', displayBlacklist)
    $template.on('change', displayPreview)

    return dialog
  }

  return Send
})
