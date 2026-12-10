-- Bolo en acústico (gig.doc.acoustic): sale en la web, la compra, el enlace y los emails.
create or replace function besta.public_gig(id text, doc jsonb) returns jsonb
language sql immutable set search_path = besta, public as $$
  select case
    when not coalesce((doc->>'published')::boolean, false) or coalesce(doc->>'status', '') = 'cancelado' then null
    when jsonb_typeof(doc->'teaser') = 'object' then jsonb_build_object(
      'id', 'secreto-' || left(md5(id), 10),
      'status', 'confirmado', 'ticketing', 'ninguna',
      'teaser', case when doc->'teaser'->>'date' = 'exacta' and not coalesce((doc->>'dateTbc')::boolean, false)
                     then doc->'teaser' else jsonb_set(doc->'teaser', '{date}', '"mes"') end,
      -- «mes» (mes y año; el «oculta» de antes cuenta igual): el último día,
      -- para que no cuente como pasado antes de tiempo. Si del bolo solo se
      -- sabe el mes, «exacta» tampoco puede desvelar más.
      'date', case
        when coalesce(doc->>'date', '') = '' then to_jsonb(''::text)
        when doc->'teaser'->>'date' = 'exacta' and not coalesce((doc->>'dateTbc')::boolean, false) then doc->'date'
        else to_jsonb(to_char(date_trunc('month', (doc->>'date')::date) + interval '1 month - 1 day', 'YYYY-MM-DD')) end,
      'time', case when doc->'teaser'->>'date' = 'exacta' and not coalesce((doc->>'dateTbc')::boolean, false) then doc->'time' else to_jsonb(''::text) end,
      'city', case when coalesce((doc->'teaser'->>'city')::boolean, false) then doc->'city' else to_jsonb(''::text) end,
      'venue', case when coalesce((doc->'teaser'->>'venue')::boolean, false) then doc->'venue' else to_jsonb(''::text) end)
      || case when coalesce((doc->'teaser'->>'event')::boolean, false) and coalesce(doc->>'event', '') <> '' then jsonb_build_object('event', doc->'event') else '{}'::jsonb end
    else jsonb_build_object(
      'id', id, 'date', doc->'date', 'time', doc->'time', 'doors', doc->'doors',
      'city', doc->'city', 'venue', doc->'venue', 'address', doc->'address',
      'status', doc->'status', 'ticketing', doc->'ticketing', 'externalUrl', doc->'externalUrl')
      || case when coalesce(doc->>'poster', '') <> '' then jsonb_build_object('poster', doc->'poster') else '{}'::jsonb end
      || case when coalesce(doc->>'guest', '') <> '' then jsonb_build_object('guest', doc->'guest') else '{}'::jsonb end
      || case when coalesce((doc->>'acoustic')::boolean, false) then '{"acoustic": true}'::jsonb else '{}'::jsonb end
      || case when coalesce((doc->>'soldOut')::boolean, false) then '{"soldOut": true}'::jsonb else '{}'::jsonb end
      || case when coalesce(doc->>'event', '') <> '' then jsonb_build_object('event', doc->'event') else '{}'::jsonb end
      -- solo el mes: ni día ni hora (el día guardado es el último del mes)
      || case when coalesce((doc->>'dateTbc')::boolean, false) then '{"dateTbc": true, "time": "", "doors": null}'::jsonb else '{}'::jsonb end
  end
$$;
