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

  // Open the send dialog for the given newsletter.
  // tid: The topic the newsletter was taken from, if any.
  // sentAt: When that topic was last sent as a newsletter, if ever.
  async function openNewsletterModal ({ subject, body, tid, sentAt }) {
    const groups = await socket.emit('admin.Newsletter.getGroups')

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
      let message = await benchpress.render('partials/newsletter-modal', { subject, body, groups, sentAt, sentDate })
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
              let override = $('#checkbox-override')[0].checked
              let blocklist = $blacklistCheck[0].checked ? $blacklist.val().split(/[\n, ]+/).filter(e => e).map(e => e.trim()) : []
              let prefixTitle = $('#checkbox-prefix-title')[0].checked

              if (!groups.length) {
                alertType('error', '[[newsletter:error.no-groups]]')
                return false
              }

              socket.emit('admin.Newsletter.send', { subject, body, groups, override, blocklist, prefixTitle, tid }).then(({ count }) => {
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
      $blacklistCheck.on('change', displayBlacklist)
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
      const body = await socket.emit('plugins.composer.renderPreview', $composer.find('textarea').val())

      openNewsletterModal({ subject, body })
    })

    $container.append(item)
  }

  $(window).on('action:composer.loaded', function (ev, data) {
    // Return early if it is a reply and not a new topic
    if (data.hasOwnProperty('composerData') && !data.composerData.isMain) return
    if (!app.user.isAdmin) return

    addComposerDropdownItem(data.post_uuid)
  })

  // Send from an existing topic, using its title and first post.
  // The menu item is added to the topic tools by the filter:topic.thread_tools hook.
  $(document).on('click', '.newsletter-topic-send', async function (e) {
    e.preventDefault()

    const tid = ajaxify.data.tid
    if (!tid) return

    try {
      const { title, content, newsletterSent } = await socket.emit('admin.Newsletter.getTopic', { tid })
      openNewsletterModal({ subject: title, body: content, tid, sentAt: newsletterSent })
    } catch (err) {
      alertType('error', err)
    }
  })
})
