// nodebb-plugin-newsletter
// Admin script.

/* global define, $, bootbox, socket */

define('admin/plugins/newsletter', [
  'alerts',
  'translator',
  'newsletter-send',
  'categorySelector'
], (alerts, translator, Send, categorySelector) => {
  const Newsletter = {}

  // Wrap a handler so it ignores more calls until it's done, and shows any error.
  // Otherwise a double-click opens two dialogs.
  function oneAtATime (handler) {
    let busy = false

    return async function (arg) {
      if (arg instanceof $.Event) arg.preventDefault()

      if (busy) return
      busy = true

      try {
        await handler.call(this, arg)
      } catch (err) {
        alerts.error(err)
      }

      busy = false
    }
  }

  // Run saves one after another, in the order they were asked for. A save can need the result
  // of the one before it, such as the id of a new template.
  function makeQueue () {
    let last = Promise.resolve()

    return (save) => {
      last = last.then(save).catch(alerts.error)
    }
  }

  // Ask before doing something that can't be undone.
  async function ask (text) {
    const translated = await translator.translate(text)

    return new Promise(resolve => bootbox.confirm(translated, resolve))
  }

  // The address of the page of the history that is showing.
  let historyUrl

  // Reload only the history, so unsaved changes on the rest of the page stay.
  async function refreshHistory () {
    if (!$('#newsletter-history').length) return

    const url = historyUrl

    try {
      const html = await $.get(url)
      const $history = $('<div>').append($.parseHTML(html)).find('#newsletter-history')

      // After a while, admins have to log in again, and this gets the login page.
      if (!$history.length) throw new Error('No history in the page.')

      // Another page was opened in the meantime.
      if (url !== historyUrl) return

      $('#newsletter-history').empty().append($history.contents())
      $('#newsletter-history .timeago').timeago()
    } catch (err) {
      alerts.alert({ type: 'warning', title: '[[global:alert.warning]]', message: '[[newsletter:acp.history.not-updated]]' })
    }
  }

  Newsletter.init = () => {
    const queueSave = makeQueue()
    const $blocklist = $('#email-global-blocklist')
    let previous = $blocklist.prop('defaultValue')

    // Save the global settings, and the template if it was edited.
    $('#save').on('click', (e) => {
      e.preventDefault()

      if (isTemplateEdited()) saveTemplate()

      queueSave(async () => {
        const saving = $blocklist.val()
        const blocklist = await Send.request('admin.Newsletter.saveBlocklist', { blocklist: saving, previous })

        // Show the saved list, unless more was typed since.
        const isUnchanged = $blocklist.val() === saving
        if (isUnchanged) $blocklist.val(blocklist)
        previous = isUnchanged ? blocklist : saving

        alerts.success('[[newsletter:acp.settings-saved]]')
      })
    })

    // Pressing Enter in the template name saves the template. Without this, the browser
    // submits the form, which reloads the page and loses any edits.
    $('.newsletter-settings').on('submit', (e) => {
      e.preventDefault()
      saveTemplate()
    })

    // Write and send a new newsletter.
    $('[data-action="newsletter.compose"]').on('click', oneAtATime(async () => {
      await Send.open({
        raw: '',
        editable: true,
        onSent: refreshHistory
      })
    }))

    // Show a sent newsletter from the history.
    $('#newsletter-history').on('click', '[data-action="newsletter.view"]', oneAtATime(async function () {
      const newsletter = await Send.request('admin.Newsletter.getHistoryItem', { id: $(this).attr('data-id') })

      // Sandboxed, so scripts in the body can't run in the ACP. It counts as part of the forum,
      // because browsers don't show the forum's own images on other sites.
      const $frame = $('<iframe sandbox="allow-same-origin" class="w-100 border-0 newsletter-history-body" style="min-height: 60vh;"></iframe>')
      $frame.attr('srcdoc', newsletter.body)

      const dialog = bootbox.dialog({
        title: $('<span>').text(newsletter.subject).html(),
        message: '<div></div>',
        size: 'large',
        onEscape: true,
        backdrop: true
      })

      dialog.find('.bootbox-body').empty().append($frame)
    }))

    // Edit a sent newsletter and send it again.
    $('#newsletter-history').on('click', '[data-action="newsletter.resend"]', oneAtATime(async function () {
      const newsletter = await Send.request('admin.Newsletter.getHistoryItem', { id: $(this).attr('data-id') })

      await Send.open({
        subject: newsletter.subject,
        // Use the content from before the template was applied, so it isn't applied twice.
        // Older newsletters only saved the final html.
        body: newsletter.content || newsletter.body,
        // Older newsletters have no saved raw content, so their html is edited instead.
        raw: newsletter.raw || undefined,
        tid: newsletter.tid || undefined,
        template: newsletter.content ? newsletter.template : undefined,
        editable: true,
        onSent: refreshHistory
      })
    }))

    // Post a sent newsletter as a new topic.
    $('#newsletter-history').on('click', '[data-action="newsletter.post"]', oneAtATime(async function () {
      const id = $(this).attr('data-id')

      const postAsTopic = oneAtATime(async function (category) {
        await Send.request('admin.Newsletter.postAsTopic', { id, cid: category.cid })

        alerts.success('[[newsletter:acp.history.posted]]')
        await refreshHistory()
      })

      await categorySelector.modal({
        title: '[[newsletter:acp.history.select-category]]',
        onSubmit: postAsTopic
      })
    }))

    // Show another page of the history, without reloading the rest of the admin page.
    $('#newsletter-history').on('click', '.pagination a[href^="?"]', function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return

      e.preventDefault()
      e.stopPropagation()

      historyUrl = new URL($(this).attr('href'), window.location.href).href
      refreshHistory()
    })

    historyUrl = window.location.href
    $('#newsletter-history .timeago').timeago()

    // Templates
    const templates = {}
    const $templates = $('#templates')
    const $templateName = $('#template-name')
    const $templateContent = $('#template-content')

    // The template in the form. Replaced whenever another one is shown, so a save or delete
    // that finishes later can tell whether its template is still there.
    let shown = { id: '' }

    function showTemplate (id) {
      const template = templates[id] || { name: '', content: '' }

      shown = { id: template.id ? String(template.id) : '' }

      $templates.val(shown.id)
      $templateName.val(template.name)
      $templateContent.val(template.content)
    }

    function isTemplateEdited () {
      const template = templates[shown.id] || { name: '', content: '' }

      return $templateName.val() !== template.name || $templateContent.val() !== template.content
    }

    // Show another template, but ask first if that would lose changes.
    const switchTemplate = oneAtATime(async (id) => {
      // Keep the current one selected while asking.
      $templates.val(shown.id)

      if (isTemplateEdited() && !await ask('[[newsletter:acp.confirm-discard-template]]')) return

      showTemplate(id)
    })

    function saveTemplate () {
      const saving = shown
      const name = $templateName.val()
      const content = $templateContent.val()

      queueSave(async () => {
        // A new template got its id from the save before this one, if there was one.
        const { id } = saving
        const { edited } = templates[id] || {}
        const template = await Send.request('admin.Newsletter.saveTemplate', { id, name, content, edited })

        if (!templates[template.id]) $templates.append($('<option>').val(template.id))
        $templates.find(`option[value="${template.id}"]`).text(template.name)

        templates[template.id] = template

        saving.id = String(template.id)

        // Leave the form alone if it shows another template by now, and keep what was typed since.
        if (shown === saving) {
          $templates.val(saving.id)
          if ($templateName.val() === name) $templateName.val(template.name)
        }

        alerts.success('[[newsletter:acp.template-saved]]')
      })
    }

    // Saved templates can't be picked until they have loaded. They would look empty,
    // and saving would replace them.
    $templates.val('').prop('disabled', true)

    async function loadTemplates () {
      try {
        const list = await Send.request('admin.Newsletter.getTemplates', {}, { canWait: true })

        list.forEach(template => { templates[template.id] = template })
        $templates.prop('disabled', false)
      } catch (err) {
        // The connection was lost. Ask again, which waits until it's back.
        if (!socket.connected) return loadTemplates()

        alerts.error(err)
      }
    }

    loadTemplates()

    $templates.on('change', () => switchTemplate($templates.val()))

    $('[data-action="template.new"]').on('click', () => switchTemplate(''))

    $('[data-action="template.save"]').on('click', saveTemplate)

    $('[data-action="template.delete"]').on('click', oneAtATime(async () => {
      const deleting = shown
      if (!deleting.id) return switchTemplate('')

      if (!await ask('[[newsletter:acp.confirm-delete-template]]')) return

      const { id } = deleting
      await Send.request('admin.Newsletter.deleteTemplate', { id })

      delete templates[id]
      $templates.find(`option[value="${id}"]`).remove()
      if (shown === deleting) showTemplate('')

      alerts.success('[[newsletter:acp.template-deleted]]')
    }))
  }

  return Newsletter
})
