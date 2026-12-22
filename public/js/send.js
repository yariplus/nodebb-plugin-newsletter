// nodebb-plugin-newsletter
// Send dialog, shared by the forum (composer and topic tools) and the ACP (compose and history re-send).

/* global define, $, socket, config, app */

define('newsletter-send', [
  'benchpress',
  'bootbox',
  'translator',
  'alerts'
], (benchpress, bootbox, translator, alerts) => {
  const Send = {}

  function translate (text) {
    return translator.translate(text)
  }

  // Stands in for the newsletter body while the email template is translated.
  // The body and subject can hold text from any forum user, such as a topic title,
  // so they are added after translating. Otherwise [[...]] in them would become markup.
  const BODY_PLACEHOLDER = '<!-- newsletter-body -->'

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
  // template: The template to select, if any.
  // editable: Show subject and content fields. The content is edited as raw markdown when
  //   raw is given, otherwise as html (administrators only).
  // onSent: Called with the send result after a successful send.
  Send.open = async ({ subject, body, raw, tid, sentAt, template, editable, onSent }) => {
    const [groups, templates, { isAdmin }] = await Promise.all([
      socket.emit('plugins.newsletter.getGroups'),
      socket.emit('plugins.newsletter.getTemplates'),
      Send.getPermissions()
    ])

    const [title, defaultSubject, sendLabel, cancelLabel] = await Promise.all([
      translate('[[newsletter:modal.title]]'),
      translate('[[newsletter:modal.default-subject]]'),
      translate('[[newsletter:modal.send]]'),
      translate('[[newsletter:modal.cancel]]')
    ])

    subject = subject || defaultSubject
    body = absolutizeUrls(body || '')

    const isHtml = editable && typeof raw !== 'string'
    const sentDate = sentAt ? new Date(sentAt).toLocaleString() : ''
    const topicUrl = tid ? `${window.location.origin}${config.relative_path}/topic/${tid}` : ''

    let message = await benchpress.render('partials/newsletter-modal', { groups, templates, sentAt, sentDate, isAdmin, editable, isHtml })
    message = await translate(message)

    const dialog = bootbox.dialog({
      title,
      message,
      size: 'large',
      buttons: {
        cancel: {
          label: cancelLabel,
          className: 'btn-link',
          callback: () => {}
        },
        send: {
          label: sendLabel,
          className: 'btn-primary',
          callback: () => {
            const groups = getSelectedGroups()
            const override = isAdmin && $override.is(':checked')
            const blocklist = $blocklistCheck.is(':checked') ? $blocklist.val().split(/[\n, ]+/).map(e => e.trim()).filter(Boolean) : []
            const prefixTitle = $prefixTitle.is(':checked')
            const template = $template.val() || null

            if (!groups.length) {
              alerts.error('[[newsletter:error.no-groups]]')
              return false
            }

            if (editable) subject = $subject.val() || defaultSubject

            const $send = dialog.find('.modal-footer .btn-primary').prop('disabled', true)

            // Wait for the preview of the latest edit to be rendered.
            rendering.then(() => socket.emit('plugins.newsletter.send', { subject, body, raw, groups, override, blocklist, prefixTitle, tid, template })).then((result) => {
              dialog.modal('hide')

              if (result.failed) {
                alerts.alert({ type: 'warning', title: '[[global:alert.warning]]', message: `[[newsletter:alert.sent-failed, ${result.count}, ${result.failed}]]` })
              } else {
                alerts.success(`[[newsletter:alert.sent-count, ${result.count}]]`)
              }

              if (typeof onSent === 'function') onSent(result)
            }, err => {
              $send.prop('disabled', false)
              alerts.error(err)
            })

            // Keep the dialog open until the newsletter is sent.
            return false
          }
        }
      }
    })

    const $everyone = dialog.find('#newsletter-group-everyone')
    const $custom = dialog.find('#custom-groups')
    const $override = dialog.find('#newsletter-override')
    const $prefixTitle = dialog.find('#newsletter-prefix-title')
    const $blocklist = dialog.find('#newsletter-blocklist')
    const $blocklistCheck = dialog.find('#newsletter-use-blocklist')
    const $blocklistForm = dialog.find('#newsletter-blocklist-form')
    const $template = dialog.find('#newsletter-template')
    const $subject = dialog.find('#newsletter-subject')
    const $content = dialog.find('#newsletter-content')

    let rendering = Promise.resolve()

    // Show the preview with the selected template applied.
    async function displayPreview () {
      const template = templates.find(t => String(t.id) === $template.val())
      const previewBody = template ? template.content.split('{body}').join(body) : body

      let html = await benchpress.render('emails/newsletter', { body: BODY_PLACEHOLDER, topicUrl, title: config.siteTitle })
      html = await translate(html)

      dialog.find('#newsletter-preview-body').html(html.split(BODY_PLACEHOLDER).join(previewBody))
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

    // Hide the other groups when 'everyone' is selected.
    function displayCustomGroups () {
      $custom.toggleClass('hidden', $everyone.is(':checked'))
    }

    // Show the blocklist when it's turned on.
    function displayBlocklist () {
      $blocklistForm.toggleClass('hidden', !$blocklistCheck.is(':checked'))
    }

    // Get the names of all selected groups.
    function getSelectedGroups () {
      if ($everyone.is(':checked')) return ['everyone']

      return dialog.find('.nl-group:checked').map((i, el) => $(el).attr('data-group')).get()
    }

    // Names are set here and not in the template, which is translated. A group owner can
    // name a group [[...]], and translating that would show other text or a link.
    groups.forEach(({ name }, i) => {
      const $group = dialog.find(`#newsletter-group-${i}`)

      $group.attr('data-group', name)
      $group.siblings('label').text(name)
    })
    templates.forEach(({ id, name }) => $template.find(`option[value="${id}"]`).text(name))

    // Set as text, not through the template, so the subject shows exactly as written.
    $subject.val(subject)
    dialog.find('#newsletter-preview-subject').text(subject)

    if (editable) {
      // Set with .val() so {username} and friends stay as typed.
      $content.val(isHtml ? body : raw)
      $content.on('input', onContentInput)
      $subject.on('input', () => dialog.find('#newsletter-preview-subject').text($subject.val()))
    }

    if (template && templates.some(t => String(t.id) === String(template))) $template.val(String(template))

    $everyone.on('change', displayCustomGroups)
    $blocklistCheck.on('change', displayBlocklist)
    $template.on('change', displayPreview)

    displayPreview()

    return dialog
  }

  return Send
})
