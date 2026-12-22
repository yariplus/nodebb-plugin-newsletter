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

  // NodeBB closes the connection when it gets a message over 1 MB. Leave a little room for the
  // rest of the message.
  const MAX_REQUEST_SIZE = 990000

  // Whether the current user can send newsletters. Checked once per page load.
  let permissions
  Send.getPermissions = () => {
    if (!app.user.uid) return Promise.resolve({ canSend: false, isAdmin: false })

    permissions = permissions || Send.request('plugins.newsletter.canSend', null, { canWait: true }).catch(() => {
      permissions = null
      return { canSend: false, isAdmin: false }
    })

    return permissions
  }

  // Ask the server for something. If the connection drops first, its answer never arrives, and
  // whatever waits for it would wait forever. Fail with lostMessage instead.
  // Without a connection, a request waits for the next one. A newsletter would then go out even
  // if its dialog was cancelled in the meantime, so fail right away unless canWait is set.
  Send.request = async (event, data, { lostMessage = '[[newsletter:error.connection-lost]]', canWait = false } = {}) => {
    if (!canWait && !socket.connected) throw new Error('[[newsletter:error.connection-lost]]')

    if (new Blob([JSON.stringify(data)]).size > MAX_REQUEST_SIZE) throw new Error('[[newsletter:error.too-large]]')

    let onDisconnect

    const disconnected = new Promise((resolve, reject) => {
      onDisconnect = () => reject(new Error(lostMessage))
      socket.on('disconnect', onDisconnect)
    })

    try {
      return await Promise.race([socket.emit(event, data), disconnected])
    } finally {
      socket.off('disconnect', onDisconnect)
    }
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
      Send.request('plugins.newsletter.getGroups'),
      Send.request('plugins.newsletter.getTemplates'),
      Send.getPermissions()
    ])

    const [title, sendLabel, sendingLabel, cancelLabel, closeLabel] = await Promise.all([
      translate('[[newsletter:modal.title]]'),
      translate('[[newsletter:modal.send]]'),
      translate('[[newsletter:modal.sending]]'),
      translate('[[newsletter:modal.cancel]]'),
      translate('[[global:buttons.close]]')
    ])

    subject = subject || ''
    body = body || ''

    // Edited html doesn't match the topic's own markdown any more, so don't keep that with it.
    const isHtml = editable && typeof raw !== 'string'
    if (isHtml) raw = ''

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
            send()

            // Keep the dialog open until the newsletter is sent.
            return false
          }
        }
      }
    })

    const $send = dialog.find('.modal-footer .btn-primary')
    const $cancel = dialog.find('.modal-footer .btn-link')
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

    // The preview has its own shadow root, so a <style> in the newsletter or its template
    // only changes the preview, and not the rest of the page.
    const preview = dialog.find('#newsletter-preview-body')[0].attachShadow({ mode: 'open' })

    // A link in the preview would leave the page and lose the newsletter.
    preview.addEventListener('click', (e) => {
      if (e.target.closest('a')) e.preventDefault()
    })

    let closed = false
    dialog.on('hide.bs.modal', (e) => { closed = closed || e.target === dialog[0] })

    async function send () {
      const groups = getSelectedGroups()

      if (!groups.length) return alerts.error('[[newsletter:error.no-groups]]')

      const template = $template.val() || null
      const override = isAdmin && $override.is(':checked')
      const prefixTitle = $prefixTitle.is(':checked')
      const blocklist = $blocklistCheck.is(':checked') ? $blocklist.val().split(/[\n, ]+/).map(e => e.trim()).filter(Boolean) : []

      setSending(true)

      try {
        if (editable) {
          subject = $subject.val()
          await renderContent()
        }

        // Cancelled while the content was still being rendered.
        if (closed) return

        // From here on, closing the dialog doesn't stop the newsletter.
        $cancel.text(closeLabel)

        const result = await Send.request(
          'plugins.newsletter.send',
          { subject, body, raw, groups, override, blocklist, prefixTitle, tid, template },
          { lostMessage: '[[newsletter:error.connection-lost-sending]]' }
        )

        if (!closed) dialog.modal('hide')

        if (result.failed) {
          alerts.alert({ type: 'warning', title: '[[global:alert.warning]]', message: `[[newsletter:alert.sent-failed, ${result.count}, ${result.failed}]]` })
        } else {
          alerts.success(`[[newsletter:alert.sent-count, ${result.count}]]`)
        }

        if (typeof onSent === 'function') onSent(result)
      } catch (err) {
        alerts.error(err)
      }

      setSending(false)
    }

    // Lock the dialog while sending. Changes made now wouldn't be in the emails.
    function setSending (sending) {
      dialog.find('#newsletter :input').not($subject).not($content).add($send).prop('disabled', sending)
      $subject.add($content).prop('readonly', sending)

      $send.text(sending ? sendingLabel : sendLabel)
      if (!sending) $cancel.text(cancelLabel)
    }

    // Show the preview with the selected template applied.
    let previewId = 0
    async function displayPreview () {
      const id = ++previewId
      const override = isAdmin && $override.is(':checked')

      let html = await benchpress.render('emails/newsletter', { body: BODY_PLACEHOLDER, topicUrl, title: config.siteTitle, override })
      html = await translate(html)

      if (id !== previewId) return

      const template = templates.find(t => String(t.id) === $template.val())
      const previewBody = template ? template.content.split('{body}').join(body) : body

      // Emails have a white background, whatever the forum's colors are.
      preview.innerHTML = '<style>:host { background: #fff; color: #000; color-scheme: light; overflow-x: auto; } .img-fluid, .img-thumbnail, .card-img-top { max-width: 100%; height: auto; }</style>' + html.split(BODY_PLACEHOLDER).join(previewBody)
    }

    // Render the content field into the newsletter body, unless that's already done.
    // Rendering can finish out of order, so only the latest one counts.
    let isRendered = true
    let renderId = 0
    async function renderContent () {
      clearTimeout(renderTimeout)

      if (isRendered) return

      const id = ++renderId
      const content = $content.val()
      const html = isHtml ? content : await Send.request('plugins.newsletter.render', { raw: content })

      if (id !== renderId) return

      if (!isHtml) raw = content
      body = html
      isRendered = true

      displayPreview()
    }

    // Update the preview shortly after the content is edited.
    let renderTimeout
    function onContentInput () {
      isRendered = false
      renderId += 1

      clearTimeout(renderTimeout)
      renderTimeout = setTimeout(() => renderContent().catch(alerts.error), 300)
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
    $override.on('change', displayPreview)

    displayPreview()

    return dialog
  }

  return Send
})
