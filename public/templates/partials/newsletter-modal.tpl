<!-- IF sentAt -->
<div class="alert alert-warning">
  [[newsletter:modal.already-sent]] {sentDate}
</div>
<!-- ENDIF sentAt -->
<p>[[newsletter:modal.preview]]</p>
<div style="border: solid #777 1px; padding: 2em;">
  {subject}
  <hr style="border-top-color: #777;">
  <!-- IMPORT emails/newsletter.tpl -->
</div>
<hr>
<div id="newsletter" class="admin">
  <!-- IMPORT partials/newsletter-groups.tpl -->
  <!-- IMPORT partials/newsletter-options.tpl -->
</div>

