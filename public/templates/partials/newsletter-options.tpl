<div class="mb-3">
  <label class="form-label fw-semibold">[[newsletter:options.label]]</label>
  {{{ if isAdmin }}}
  <div class="form-check form-switch">
    <input type="checkbox" class="form-check-input" role="switch" id="newsletter-override">
    <label class="form-check-label" for="newsletter-override">[[newsletter:options.override]]</label>
  </div>
  {{{ end }}}
  <div class="form-check form-switch">
    <input type="checkbox" class="form-check-input" role="switch" id="newsletter-prefix-title" checked>
    <label class="form-check-label" for="newsletter-prefix-title">[[newsletter:options.prefix-title]]</label>
  </div>
  <div class="form-check form-switch">
    <input type="checkbox" class="form-check-input" role="switch" id="newsletter-use-blocklist">
    <label class="form-check-label" for="newsletter-use-blocklist">[[newsletter:options.blocklist]]</label>
  </div>
  <div class="mt-2 hidden" id="newsletter-blocklist-form">
    <label class="form-label" for="newsletter-blocklist">[[newsletter:options.blocklist-help]]</label>
    <textarea class="form-control" rows="4" id="newsletter-blocklist" placeholder="user@example.com, user2@example.com"></textarea>
  </div>
</div>
