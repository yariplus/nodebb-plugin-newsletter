<h1 align="center">
  NodeBB Plugin Newsletter
  <br>
</h1>

<h4 align="center">Send e-mail newsletters to your users.</h4>

<p align="center">
  <a href="https://www.npmjs.com/package/nodebb-plugin-newsletter"><img src="https://img.shields.io/npm/v/nodebb-plugin-newsletter" alt=""></a>
  <a href="http://standardjs.com/"><img src="https://img.shields.io/badge/code%20style-standard-ff69b4" alt=""></a>
  <a href="https://raw.githubusercontent.com/yariplus/nodebb-plugin-newsletter/master/LICENSE"><img src="https://img.shields.io/npm/l/nodebb-plugin-newsletter" alt=""></a>
</p>

<br>

The newsletter plugin lets [NodeBB](https://nodebb.org/) forum administrators, and anyone given the **Send newsletters** privilege, email newsletters to all users or to chosen groups.

It needs NodeBB 4.14 or later.

## Sending a newsletter

- **From the composer:** when writing a new topic, choose *Send as Newsletter* from the submit menu (or the newspaper button on mobile). The unsaved title and content are used.
- **From a topic:** choose *Send as Newsletter* in the topic tools to send its first post. Emails link back to the topic, and the dialog warns if the topic was already sent.
- **From the ACP:** *Plugins > Newsletter > Compose Newsletter* writes one in Markdown.

The send dialog shows a preview, and lets you choose the groups, a template, whether to prefix the subject with the forum title, and extra addresses to skip. Administrators can also override users' subscription settings.

`{username}` in a newsletter or template is replaced with each recipient's username. It doesn't work in the subject or in Markdown links.

Mail clients don't play videos, so embedded videos become links.

## Administration

The plugin's page in the admin control panel (ACP) is only for administrators, not for other staff with the *Settings* admin privilege.

*Plugins > Newsletter* in the ACP has:

- **Global email blocklist:** addresses that never receive newsletters.
- **Templates:** HTML that wraps newsletters, with `{body}` where the newsletter goes.
- **History:** every sent newsletter, with its sender, its groups and how many users got it. You can view, edit and re-send, or post one as a topic.

Grant the **Send newsletters** global privilege in *Manage > Privileges* to let non-administrators send. They can only send Markdown, which is rendered on the server, and can't override subscriptions.

## Subscriptions

Users are subscribed until they opt out with the *Receive Newsletters* switch in their settings, or with the unsubscribe link in each newsletter. Newsletters include `List-Unsubscribe` headers, so mail clients' one-click unsubscribe works too. If an administrator overrides subscriptions, the email says so instead of showing the link, but the headers are still there.

Banned users and users without a confirmed email (unless *Include unverified emails* is on) never receive newsletters.
