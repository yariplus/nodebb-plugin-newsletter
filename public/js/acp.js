// nodebb-plugin-newsletter
// Admin script.

/* global define, $, socket, bootbox, ajaxify */

define('admin/plugins/newsletter', [
  'alerts',
  'translator',
  'newsletter-send',
  'categorySelector'
], (alerts, translator, Send, categorySelector) => {
  const Newsletter = {}

  Newsletter.init = () => {
    // Save the global settings, and the template if it was edited.
    $('#save').on('click', (e) => {
      e.preventDefault()

      if (isTemplateEdited()) saveTemplate()

      socket.emit('admin.Newsletter.saveBlocklist', { blocklist: $('#email-global-blocklist').val() }, (err, blocklist) => {
        if (err) return alerts.error(err)

        $('#email-global-blocklist').val(blocklist)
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
    $('[data-action="newsletter.compose"]').on('click', () => {
      Send.open({
        raw: '',
        editable: true,
        onSent: () => ajaxify.refresh()
      })
    })

    // Show a sent newsletter from the history.
    $('.newsletter-history').on('click', '[data-action="newsletter.view"]', function (e) {
      e.preventDefault()

      socket.emit('admin.Newsletter.getHistoryItem', { id: $(this).attr('data-id') }, (err, newsletter) => {
        if (err) return alerts.error(err)

        // Sandboxed, so scripts in the body can't run in the ACP.
        const $frame = $('<iframe sandbox class="w-100 border-0 newsletter-history-body" style="min-height: 60vh;"></iframe>')
        $frame.attr('srcdoc', newsletter.body)

        const dialog = bootbox.dialog({
          title: $('<span>').text(newsletter.subject).html(),
          message: '<div></div>',
          size: 'large',
          onEscape: true,
          backdrop: true
        })

        dialog.find('.bootbox-body').empty().append($frame)
      })
    })

    // Edit a sent newsletter and send it again.
    $('.newsletter-history').on('click', '[data-action="newsletter.resend"]', function () {
      socket.emit('admin.Newsletter.getHistoryItem', { id: $(this).attr('data-id') }, (err, newsletter) => {
        if (err) return alerts.error(err)

        Send.open({
          subject: newsletter.subject,
          // Use the content from before the template was applied, so it isn't applied twice.
          // Older newsletters only saved the final html.
          body: newsletter.content || newsletter.body,
          // Older newsletters have no saved raw content, so their html is edited instead.
          raw: newsletter.raw || undefined,
          tid: newsletter.tid || undefined,
          template: newsletter.content ? newsletter.template : undefined,
          editable: true,
          onSent: () => ajaxify.refresh()
        })
      })
    })

    // Post a sent newsletter as a new topic.
    $('.newsletter-history').on('click', '[data-action="newsletter.post"]', function () {
      const id = $(this).attr('data-id')

      categorySelector.modal({
        title: '[[newsletter:acp.history.select-category]]',
        onSubmit: (category) => {
          socket.emit('admin.Newsletter.postAsTopic', { id, cid: category.cid }, (err) => {
            if (err) return alerts.error(err)

            alerts.success('[[newsletter:acp.history.posted]]')
            ajaxify.refresh()
          })
        }
      })
    })

    $('.newsletter-history .timeago').timeago()

    // Templates
    const templates = {}
    const $templates = $('#templates')
    const $templateName = $('#template-name')
    const $templateContent = $('#template-content')

    function showTemplate (id) {
      const template = templates[id] || { name: '', content: '' }

      $templates.val(template.id ? String(template.id) : '')
      $templateName.val(template.name)
      $templateContent.val(template.content)
    }

    function isTemplateEdited () {
      const template = templates[$templates.val()] || { name: '', content: '' }

      return $templateName.val() !== template.name || $templateContent.val() !== template.content
    }

    function saveTemplate () {
      const data = {
        id: $templates.val(),
        name: $templateName.val(),
        content: $templateContent.val()
      }

      socket.emit('admin.Newsletter.saveTemplate', data, (err, template) => {
        if (err) return alerts.error(err)

        if (!templates[template.id]) $templates.append($('<option>').val(template.id))
        $templates.find(`option[value="${template.id}"]`).text(template.name)

        templates[template.id] = template
        showTemplate(template.id)

        alerts.success('[[newsletter:acp.template-saved]]')
      })
    }

    // Saved templates can't be picked until they have loaded. They would look empty,
    // and saving would replace them.
    $templates.val('').prop('disabled', true)

    socket.emit('admin.Newsletter.getTemplates', {}, (err, list) => {
      if (err) return alerts.error(err)

      list.forEach(template => { templates[template.id] = template })
      $templates.prop('disabled', false)
    })

    $templates.on('change', () => showTemplate($templates.val()))

    $('[data-action="template.new"]').on('click', () => showTemplate(''))

    $('[data-action="template.save"]').on('click', saveTemplate)

    $('[data-action="template.delete"]').on('click', async () => {
      const id = $templates.val()
      if (!id) return showTemplate('')

      const confirmText = await translator.translate('[[newsletter:acp.confirm-delete-template]]')

      bootbox.confirm(confirmText, okay => {
        if (!okay) return

        socket.emit('admin.Newsletter.deleteTemplate', { id }, err => {
          if (err) return alerts.error(err)

          delete templates[id]
          $templates.find(`option[value="${id}"]`).remove()
          showTemplate('')

          alerts.success('[[newsletter:acp.template-deleted]]')
        })
      })
    })
  }

  return Newsletter
})
