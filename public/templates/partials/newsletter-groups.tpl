<p>
<div class="form-group">
  <label class="form-label" for="newsletter-group">[[newsletter:groups.label]]</label>
  <label class="mdl-switch mdl-js-switch mdl-js-ripple-effect" for="checkbox-everyone">
    <input type="checkbox" id="checkbox-everyone" class="nl-group mdl-switch__input">
    <span class="mdl-switch__label">[[newsletter:groups.everyone]]</span>
  </label>
  <div id="custom-groups">
    <label class="mdl-switch mdl-js-switch mdl-js-ripple-effect" for="checkbox-administrators">
      <input type="checkbox" id="checkbox-administrators" class="nl-group mdl-switch__input">
      <span class="mdl-switch__label">[[newsletter:groups.administrators]]</span>
    </label>
    <!-- BEGIN groups -->
    <label class="mdl-switch mdl-js-switch mdl-js-ripple-effect" for="checkbox-{groups.name}">
      <input type="checkbox" id="checkbox-{groups.name}" class="nl-group mdl-switch__input">
      <span class="mdl-switch__label">{groups.name}</span>
    </label>
    <!-- END groups -->
  </div>
</div>
