<div class="acp-page-container">
  <!-- IMPORT admin/partials/settings/header.tpl -->

  <div class="row m-0">
    <div id="spy-container" class="col-12 col-md-8 px-0 mb-4" tabindex="0">
      <form role="form" class="newsletter-settings" autocomplete="off">
        <div class="mb-4">
          <h5 class="fw-bold tracking-tight settings-header">{{tx("newsletter:acp.global-settings")}}</h5>

          <div class="mb-3">
            <label class="form-label" for="email-global-blocklist">{{tx("newsletter:acp.global-blocklist")}}</label>
            <textarea class="form-control blocklist" id="email-global-blocklist" name="email-global-blocklist" placeholder="user@example.com, user2@example.com">{blocklist}</textarea>
            <p class="form-text">
              {{tx("newsletter:acp.global-blocklist-help")}}
            </p>
          </div>
        </div>
        <div class="mb-4">
          <h5 class="fw-bold tracking-tight settings-header">{{tx("newsletter:acp.templates")}}</h5>

          <div class="mb-3">
            <label class="form-label" for="templates">{{tx("newsletter:acp.select-template")}}</label>
            <div class="d-flex justify-content-between gap-1">
              <select id="templates" class="form-select">
                <option value="">{{tx("newsletter:acp.new-template")}}</option>
                {{{ each templates }}}
                <option value="{./id}">{./name}</option>
                {{{ end }}}
              </select>
              <button class="btn btn-success text-nowrap" type="button" data-action="template.new" title="{{tx("newsletter:acp.new-template")}}"><i class="fa fa-fw fa-regular fa-square-plus"></i></button>
              <button class="btn btn-danger text-nowrap" type="button" data-action="template.delete" title="{{tx("newsletter:acp.delete-template")}}"><i class="fa fa-fw fa-regular fa-trash-can"></i></button>
            </div>
          </div>
          <div class="mb-3">
            <label class="form-label" for="template-name">{{tx("newsletter:acp.template-name")}}</label>
            <input type="text" class="form-control" id="template-name" maxlength="255">
          </div>
          <div class="mb-3">
            <label class="form-label" for="template-content">{{tx("newsletter:acp.template-content")}}</label>
            <textarea class="form-control font-monospace template-content" id="template-content" spellcheck="false" placeholder="&lt;h1&gt;Monthly Update&lt;/h1&gt;&#10;&#123;body&#125;"></textarea>
            <p class="form-text">{{tx("newsletter:acp.template-help")}}</p>
          </div>
          <button class="btn btn-primary" type="button" data-action="template.save">{{tx("newsletter:acp.save-template")}}</button>
        </div>
        <div class="mb-4">
          <h5 class="fw-bold tracking-tight settings-header">{{tx("newsletter:acp.history")}}</h5>

          <div id="newsletter-history">
            {{{ if newsletters.length }}}
            <div class="table-responsive">
              <table class="table table-sm text-sm">
                <thead>
                  <tr>
                    <th>{{tx("newsletter:acp.history.date")}}</th>
                    <th>{{tx("newsletter:acp.history.subject")}}</th>
                    <th>{{tx("newsletter:acp.history.groups")}}</th>
                    <th class="text-end">{{tx("newsletter:acp.history.recipients")}}</th>
                    <th>{{tx("newsletter:acp.history.sender")}}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {{{ each newsletters }}}
                  <tr>
                    <td><span class="timeago" title="{./timestampISO}"></span></td>
                    <td class="history-subject">
                      <a href="#" data-action="newsletter.view" data-id="{./id}">{./subject}</a>
                      {{{ if ./topicUrl }}}
                      <a href="{./topicUrl}" target="_blank" title="{{tx("newsletter:acp.history.view-topic")}}"><i class="fa fa-fw fa-link"></i></a>
                      {{{ end }}}
                    </td>
                    <td class="history-groups">
                      {./groups}
                      {{{ if ./override }}}
                      <span class="badge text-bg-warning">{{tx("newsletter:acp.history.override")}}</span>
                      {{{ end }}}
                    </td>
                    <td class="text-end">
                      {./recipientCount}
                      {{{ if ./failedCount }}}
                      <span class="badge text-bg-danger" title="{{tx("newsletter:acp.history.failed")}}">{./failedCount}</span>
                      {{{ end }}}
                    </td>
                    <td class="history-sender">
                      {{{ if ./sender }}}
                      <a href="{config.relative_path}/user/{./sender.userslug}" target="_blank">{./sender.username}</a>
                      {{{ else }}}
                      {{tx("global:former-user")}}
                      {{{ end }}}
                    </td>
                    <td class="text-end text-nowrap history-buttons">
                      <button type="button" class="btn btn-sm btn-light" data-action="newsletter.resend" data-id="{./id}" title="{{tx("newsletter:acp.history.resend")}}"><i class="fa fa-fw fa-paper-plane"></i></button>
                      {{{ if ./canPost }}}
                      <button type="button" class="btn btn-sm btn-light" data-action="newsletter.post" data-id="{./id}" title="{{tx("newsletter:acp.history.post")}}"><i class="fa fa-fw fa-pencil"></i></button>
                      {{{ end }}}
                    </td>
                  </tr>
                  {{{ end }}}
                </tbody>
              </table>
            </div>
            <!-- IMPORT admin/partials/paginator.tpl -->
            {{{ else }}}
            <p class="text-muted">{{tx("newsletter:acp.history.empty")}}</p>
            {{{ end }}}
          </div>
        </div>
        <div class="mb-4">
          <h5 class="fw-bold tracking-tight settings-header">{{tx("newsletter:acp.send-newsletter")}}</h5>

          <p class="form-text">{{tx("newsletter:acp.compose-help")}}</p>
          <button class="btn btn-primary" type="button" data-action="newsletter.compose"><i class="fa fa-fw fa-pencil"></i> {{tx("newsletter:acp.compose")}}</button>
        </div>
      </form>
    </div>

    <!-- IMPORT admin/partials/settings/toc.tpl -->
  </div>
</div>
