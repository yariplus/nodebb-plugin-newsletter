<div class="mb-3">
  <label class="form-label fw-semibold">[[newsletter:groups.label]]</label>
  <div class="form-check form-switch">
    <input type="checkbox" class="form-check-input nl-group" role="switch" id="newsletter-group-everyone" data-group="everyone">
    <label class="form-check-label" for="newsletter-group-everyone">[[newsletter:groups.everyone]]</label>
  </div>
  <div id="custom-groups">
    <div class="form-check form-switch">
      <input type="checkbox" class="form-check-input nl-group" role="switch" id="newsletter-group-administrators" data-group="administrators">
      <label class="form-check-label" for="newsletter-group-administrators">[[newsletter:groups.administrators]]</label>
    </div>
    {{{ each groups }}}
    <div class="form-check form-switch">
      <input type="checkbox" class="form-check-input nl-group" role="switch" id="newsletter-group-{@index}" data-group="{./name}">
      <label class="form-check-label" for="newsletter-group-{@index}">{./name}</label>
    </div>
    {{{ end }}}
  </div>
</div>
