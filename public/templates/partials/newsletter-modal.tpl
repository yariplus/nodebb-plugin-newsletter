<div id="newsletter">
  {{{ if sentAt }}}
  <div class="alert alert-warning">
    [[newsletter:modal.already-sent]] {sentDate}
  </div>
  {{{ end }}}
  {{{ if editable }}}
  <div class="mb-3">
    <label class="form-label fw-semibold" for="newsletter-subject">[[newsletter:modal.subject]]</label>
    <input type="text" class="form-control" id="newsletter-subject" maxlength="255" placeholder="[[newsletter:modal.default-subject]]">
  </div>
  <div class="mb-3">
    <label class="form-label fw-semibold" for="newsletter-content">
      {{{ if isHtml }}}[[newsletter:modal.content-html]]{{{ else }}}[[newsletter:modal.content]]{{{ end }}}
    </label>
    <textarea class="form-control font-monospace" id="newsletter-content" rows="10" spellcheck="false"></textarea>
  </div>
  {{{ end }}}
  {{{ if templates.length }}}
  <div class="mb-3">
    <label class="form-label fw-semibold" for="newsletter-template">[[newsletter:modal.template]]</label>
    <select class="form-select" id="newsletter-template">
      <option value="">[[newsletter:modal.no-template]]</option>
      {{{ each templates }}}
      <option value="{./id}"></option>
      {{{ end }}}
    </select>
  </div>
  {{{ end }}}
  <!-- IMPORT partials/newsletter-groups.tpl -->
  <!-- IMPORT partials/newsletter-options.tpl -->
  <label class="form-label fw-semibold">[[newsletter:modal.preview]]</label>
  <div class="border rounded p-3 newsletter-preview">
    <div class="fw-semibold" id="newsletter-preview-subject"></div>
    <hr>
    <div class="rounded p-2" id="newsletter-preview-body"></div>
  </div>
</div>
