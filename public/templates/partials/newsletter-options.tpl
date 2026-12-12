  <div class="form-group">
    <label class="form-label" for="newsletter-group">[[newsletter:options.label]]</label>
    <!-- IF isAdmin -->
    <label class="mdl-switch mdl-js-switch mdl-js-ripple-effect" for="checkbox-override">
      <input type="checkbox" id="checkbox-override" class="mdl-switch__input">
      <span class="mdl-switch__label">[[newsletter:options.override]]</span>
    </label>
    <!-- ENDIF isAdmin -->
    <label class="mdl-switch mdl-js-switch mdl-js-ripple-effect" for="checkbox-blacklist">
      <input type="checkbox" id="checkbox-blacklist" class="mdl-switch__input">
      <span class="mdl-switch__label">[[newsletter:options.blocklist]]</span>
    </label>
    <div class="form-group" id="newsletter-blacklist-form">
      <label class="form-label" for="newsletter-blacklist">[[newsletter:options.blocklist-help]]</label>
      <textarea class="form-control" rows="5" id="newsletter-blacklist"></textarea>
    </div>
    <label class="mdl-switch mdl-js-switch mdl-js-ripple-effect" for="checkbox-prefix-title">
      <input type="checkbox" id="checkbox-prefix-title" class="mdl-switch__input" checked>
      <span class="mdl-switch__label">[[newsletter:options.prefix-title]]</span>
    </label>
  </div>
