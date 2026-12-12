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

          <div class="">
            <label class="form-label" for="templates">{{tx("newsletter:acp.select-template")}}</label>
            <div class="d-flex justify-content-between gap-1">
              <select id="templates" class="form-select">
                <option value="defaultTemplate">{{tx("newsletter:acp.default-template")}}</option>
              </select>
              <button class="btn btn-success text-nowrap" type="button" data-action="template.new"><i class="fa fa-fw fa-regular fa-square-plus"></i></button>
              <button class="btn btn-danger text-nowrap" type="button" data-action="template.delete"><i class="fa fa-fw fa-regular fa-trash-can"></i></button>
            </div>
          </div>
          <div id="template-editor" class="quill"></div>
        </div>
        <div class="mb-4">
          <h5 class="fw-bold tracking-tight settings-header">{{tx("newsletter:acp.history")}}</h5>

          <div>{{tx("newsletter:acp.show-history")}}</div>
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
