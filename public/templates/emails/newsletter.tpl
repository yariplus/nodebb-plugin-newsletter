{{body}}

<!-- IF topicUrl -->
<p<!-- IF rtl --> dir="rtl"<!-- ENDIF rtl -->>
	<a href="{topicUrl}">{{tx("newsletter:view-topic")}}</a>
</p>
<!-- ENDIF topicUrl -->

<p<!-- IF rtl --> dir="rtl"<!-- ENDIF rtl -->>
	{{tx("email:closing")}}<br />
	<strong>{title}</strong>
</p>

<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" width="100%" style="max-width: 680px;">
  <tr>
    <td<!-- IF rtl --> dir="rtl"<!-- ENDIF rtl --> style="width: 100%;font-size: 12px; font-family: -apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif,Apple Color Emoji,Segoe UI Emoji,Segoe UI Symbol; line-height:18px; text-align: center; color: #888888;">
<!-- IF override -->
        {{tx("newsletter:unsub.override")}}
<!-- ELSE -->
        {{tx("newsletter:unsub.info")}} <a href="{url}/uid/{uid}/settings">{{tx("email:unsub.cta")}}</a>.
        <br />{{tx("email:notif.post.unsub.one-click")}} <a href="{unsubUrl}">{{tx("email:unsubscribe")}}</a>.
<!-- ENDIF override -->
    </td>
  </tr>
</table>

