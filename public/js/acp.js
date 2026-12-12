// nodebb-plugin-newsletter
// Admin script.

/* global define, $, app, socket, tinymce, bootbox */

define('admin/plugins/newsletter', [
  'quill',
  'settings',
  'alerts',
  'translator',
  'uploader',
], (quill, settings, alerts, translator, uploader) => {
  const Newsletter = {}

  Newsletter.init = () => {
    let $everyone = $('#checkbox-everyone')
    let $custom = $('#custom-groups')
    let $blocklistGlobalText = $('#email-global-blocklist')
    let $blocklistCheck = $('#use-blocklist')
    let $blocklistText = $('#email-blocklist')
    let $blocklistDiv = $('#email-blocklist-div')

    // Fade custom groups on page load or 'everyone' toggle.
    function displayCustomGroups () {
      if ($everyone[0].checked) {
        $custom.fadeOut()
      } else {
        $custom.fadeIn()
      }
    }

    // Fade blocklist on option toggle.
    function displayBlocklist () {
      if ($blocklistCheck[0].checked) {
        $blocklistDiv.fadeIn()
      } else {
        $blocklistDiv.fadeOut()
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

    // Display options on page load.
    function displayOptions () {
      if ($blocklistCheck[0].checked) $blocklistDiv.show()
      //if ($everyone[0].checked) $custom.hide()
    }

    // Fade in page on load.
    function setupPage () {
      displayOptions()
      //$newsletter.fadeIn()
    }

    $('#newsletter-send').click(async () => {
      const confirmText = await translator.translate('[[newsletter:alert.confirm-send]]')

      bootbox.confirm(confirmText, okay => {
        if (!okay) return

        let subject = $('#newsletter-subject').val()
        let body = tinymce.activeEditor.getContent()
        let groups = getSelectedGroups()
        let override = $('#checkbox-override')[0].checked
        let blocklist = $blocklistCheck[0].checked ? $blocklistText.val().split(/[\n, ]+/).filter(e => e).map(e => e.trim()) : []
        let prefixTitle = $('#checkbox-prefix-title')[0].checked

        if (!groups.length) return alerts.error('[[newsletter:error.no-groups]]')

        socket.emit('admin.Newsletter.send', {
          subject,
          body,
          groups,
          override,
          blocklist,
          prefixTitle,
        }, err => {
          if (err) {
            alerts.error(err)
          } else {
            alerts.success('[[newsletter:alert.sent]]')
          }
        })
      })
    })

    // Show a sent newsletter from the history.
    $('.newsletter-history').on('click', '[data-action="newsletter.view"]', function (e) {
      e.preventDefault()

      socket.emit('admin.Newsletter.getHistoryItem', { id: $(this).attr('data-id') }, (err, newsletter) => {
        if (err) return alerts.error(err)

        // The body is shown in a sandboxed frame, so any scripts in it can't run in the ACP.
        const $frame = $('<iframe sandbox class="w-100 border-0 newsletter-history-body" style="min-height: 60vh;"></iframe>')
        $frame.attr('srcdoc', newsletter.body)

        const dialog = bootbox.dialog({
          title: $('<span>').text(newsletter.subject).html(),
          message: '<div></div>',
          size: 'large',
          onEscape: true,
          backdrop: true,
        })

        dialog.find('.bootbox-body').empty().append($frame)
      })
    })

    $('.newsletter-history .timeago').timeago()

    // Load saved blocklist.
    socket.emit('admin.Newsletter.getBlocklist', {}, (err, blocklist) => {
      if (!err && blocklist) $blocklistText.val(blocklist)
    })

    let templateEditor = new quill('#template-editor', {
      theme: 'snow'
    })

    let newletterEditor = new quill('#newsletter-editor', {
      theme: 'snow'
    })

    $everyone.on('change', displayCustomGroups)
    $blocklistCheck.on('change', displayBlocklist)
    setupPage()
  }

  return Newsletter
})
