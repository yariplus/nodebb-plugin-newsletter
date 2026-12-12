<link href="https://cdn.quilljs.com/1.3.6/quill.snow.css" rel="stylesheet">

<div class="acp-page-container">
  <!-- IMPORT admin/partials/settings/header.tpl -->

  <div class="row m-0">
    <div id="spy-container" class="col-12 col-md-8 px-0 mb-4" tabindex="0">
      <form role="form" class="newletter-settings">
        <div class="mb-4">
          <h5 class="fw-bold tracking-tight settings-header">{{tx("newsletter:acp.global-settings")}}</h5>

          <div class="mb-3">
            <label class="form-label" for="email-global-blocklist">{{tx("newsletter:acp.global-blocklist")}}</label>
            <textarea class="form-control blocklist" id="email-global-blocklist" name="email-global-blocklist" placeholder="user@example.com, user2@example.com"></textarea>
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

          {{{ if newsletters.length }}}
          <div class="table-responsive">
            <table class="table table-sm text-sm newsletter-history">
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
                  <td class="text-nowrap"><span class="timeago" title="{./timestampISO}"></span></td>
                  <td>
                    <a href="#" data-action="newsletter.view" data-id="{./id}">{./subject}</a>
                    {{{ if ./topicUrl }}}
                    <a href="{./topicUrl}" target="_blank" title="{{tx("newsletter:acp.history.view-topic")}}"><i class="fa fa-fw fa-link"></i></a>
                    {{{ end }}}
                  </td>
                  <td>
                    {./groups}
                    {{{ if ./override }}}
                    <span class="badge text-bg-warning">{{tx("newsletter:acp.history.override")}}</span>
                    {{{ end }}}
                  </td>
                  <td class="text-end">{./recipientCount}</td>
                  <td>
                    {{{ if ./sender }}}
                    <a href="{config.relative_path}/user/{./sender.userslug}" target="_blank">{./sender.username}</a>
                    {{{ else }}}
                    {{tx("global:former-user")}}
                    {{{ end }}}
                  </td>
                  <td class="text-end text-nowrap">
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
        <div class="mb-4">
          <h5 class="fw-bold tracking-tight settings-header">{{tx("newsletter:acp.send-newsletter")}}</h5>

          <div id="newsletter-editor" class="quill"></div>

          <div class="mb-3 form-check form-switch">
						<input type="checkbox" class="form-check-input" name="use-blocklist" id="use-blocklist">
						<label class="form-check-label" for="use-blocklist">
							{{tx("newsletter:acp.use-blocklist")}}
						</label>
					</div>
          <div class="mb-3" id="email-blocklist-div">
            <label class="form-label" for="email-blocklist">{{tx("newsletter:acp.blocklist")}}</label>
            <textarea class="form-control blocklist" id="email-blocklist" name="email-blocklist" placeholder="user@example.com, user2@example.com"></textarea>
            <p class="form-text">
              {{tx("newsletter:acp.blocklist-help")}}
            </p>
          </div>
        </div>
      </form>
    </div>

    <!-- IMPORT admin/partials/settings/toc.tpl -->
  </div>
</div>
