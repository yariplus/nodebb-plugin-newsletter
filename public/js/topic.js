// nodebb-plugin-newsletter
// Client script.

/* global $, socket, ajaxify, app */

$(document).ready(function () {
  function getSend () {
    return new Promise(resolve => require(['newsletter-send'], resolve))
  }

  function alertError (err) {
    require(['alerts'], alerts => alerts.error(err))
  }

  async function canSend () {
    if (!app.user.uid) return false

    const Send = await getSend()
    const { canSend } = await Send.getPermissions()

    return canSend
  }

  // Add "Send as Newsletter" to the composer's submit menu, for new topics only.
  require(['hooks'], (hooks) => {
    hooks.on('filter:composer.create', async (hookData) => {
      const { postData, createData } = hookData
      const isTopic = postData && (postData.isMain || (postData.action === 'topics.post'))

      if (isTopic && Array.isArray(createData.submitOptions) && await canSend()) {
        createData.submitOptions.push({
          action: 'newsletter',
          text: '[[newsletter:send.as.newsletter]]',
          icon: 'fa fa-fw fa-newspaper-o'
        })
      }

      return hookData
    })
  })

  // The submit menu isn't shown on small screens, so add a button to the mobile composer header.
  $(window).on('action:composer.loaded', function (ev, data) {
    const $composer = $(data.postContainer || `.composer[data-uuid="${data.post_uuid}"]`)
    if (!$composer.find('[data-action="newsletter"]').length) return

    const $mobileButtons = $composer.find('.mobile-navbar .composer-submit').parent()
    if (!$mobileButtons.length || $mobileButtons.find('.newsletter-composer-send').length) return

    require(['translator'], async (translator) => {
      const title = await translator.translate('[[newsletter:send.as.newsletter]]')
      const $button = $('<button type="button" class="btn btn-sm btn-primary fs-5 newsletter-composer-send" data-action="newsletter" tabindex="-1"><i class="fa fa-fw fa-newspaper-o"></i></button>')

      $button.attr('title', title).attr('aria-label', title)
      $mobileButtons.prepend($button)
    })
  })

  // Send from the composer, using the unsaved title and content.
  $(document).on('click', '.composer [data-action="newsletter"]', async function (e) {
    e.preventDefault()

    const $composer = $(this).closest('.composer')
    const subject = $composer.find('input.title').val()
    const raw = $composer.find('textarea.write').val()

    try {
      const body = await socket.emit('plugins.composer.renderPreview', raw)
      const Send = await getSend()

      Send.open({ subject, body, raw })
    } catch (err) {
      alertError(err)
    }
  })

  // Send from an existing topic, using its title and first post.
  // The menu item is added to the topic tools by the filter:topic.thread_tools hook.
  $(document).on('click', '.newsletter-topic-send', async function (e) {
    e.preventDefault()

    const tid = ajaxify.data.tid
    if (!tid) return

    try {
      const { title, content, newsletterSent } = await socket.emit('plugins.newsletter.getTopic', { tid })
      const Send = await getSend()
      Send.open({ subject: title, body: content, tid, sentAt: newsletterSent })
    } catch (err) {
      alertError(err)
    }
  })
})
