<!-- IF sentAt -->
<div class="alert alert-warning">
  [[newsletter:modal.already-sent]] {sentDate}
</div>
<!-- ENDIF sentAt -->
<!-- IF editable -->
<div class="mb-3">
  <label class="form-label" for="newsletter-subject">[[newsletter:modal.subject]]</label>
  <input type="text" class="form-control" id="newsletter-subject" value="{subject}">
</div>
<div class="mb-3">
  <label class="form-label" for="newsletter-content">
    <!-- IF isHtml -->[[newsletter:modal.content-html]]<!-- ELSE -->[[newsletter:modal.content]]<!-- ENDIF isHtml -->
  </label>
  <textarea class="form-control font-monospace" id="newsletter-content" rows="10" spellcheck="false"></textarea>
</div>
<!-- ENDIF editable -->
<!-- IF templates.length -->
<div class="mb-3">
  <label class="form-label" for="newsletter-template">[[newsletter:modal.template]]</label>
  <select class="form-select" id="newsletter-template">
    <option value="">[[newsletter:modal.no-template]]</option>
    <!-- BEGIN templates -->
    <option value="{templates.id}">{templates.name}</option>
    <!-- END templates -->
  </select>
</div>
<!-- ENDIF templates.length -->
<p>[[newsletter:modal.preview]]</p>
<div style="border: solid #777 1px; padding: 2em;">
  <span id="newsletter-preview-subject">{subject}</span>
  <hr style="border-top-color: #777;">
  <div id="newsletter-preview-body">
    <!-- IMPORT emails/newsletter.tpl -->
  </div>
</div>
<hr>
<div id="newsletter" class="admin">
  <!-- IMPORT partials/newsletter-groups.tpl -->
  <!-- IMPORT partials/newsletter-options.tpl -->
</div>

