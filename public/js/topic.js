// nodebb-plugin-newsletter
// Client script.

/* global $, socket, ajaxify */

$('document').ready(function () {
  function getSend () {
    return new Promise(resolve => require(['newsletter-send'], resolve))
  }

  async function translate (text) {
    const translator = await import('translator')
    return translator.translate(text)
  }

  function alertError (err) {
    require(['alerts'], alerts => alerts.error(err))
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

      const Send = await getSend()
      Send.open({ subject, body, raw })
    })

    $container.append(item)
  }

  $(window).on('action:composer.loaded', async function (ev, data) {
    // Return early if it is a reply and not a new topic
    if (data.hasOwnProperty('composerData') && !data.composerData.isMain) return

    const Send = await getSend()
    const { canSend } = await Send.getPermissions()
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
      const Send = await getSend()
      Send.open({ subject: title, body: content, tid, sentAt: newsletterSent })
    } catch (err) {
      alertError(err)
    }
  })
})
