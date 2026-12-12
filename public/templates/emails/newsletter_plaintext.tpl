{{body}}

<!-- IF topicUrl -->
{{tx("newsletter:view-topic")}}: {topicUrl}
<!-- ENDIF topicUrl -->

{{tx("email:closing")}}
{title}

===

<!-- IF override -->
{{tx("newsletter:unsub.override")}}
<!-- ELSE -->
{{tx("newsletter:unsub.info")}}
{{tx("email:unsub.cta")}}: {url}/user/{userslug}/settings#newsletter
{{tx("email:notif.post.unsub.one-click")}}: {unsubUrl}
<!-- ENDIF override -->

