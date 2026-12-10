-- La web pública ya no ve cuántas entradas quedan (antes, «free» con el
-- número exacto, por evento y por tipo). Solo un nivel:
--   agotado · ultimas (quedan pocas: 10 o menos, o menos del 10 %) · ok
-- y «selling» = se están vendiendo rápido (en 24 h, 10 o más, o el 5 % del aforo).
-- La suite sigue viendo los números (lee las tablas con su sesión).
create or replace function besta.stock_level(free int, total int) returns text
language sql immutable as $$
  select case when free <= 0 then 'agotado'
              when free <= greatest(10, ceil(coalesce(total, 0) * 0.1)) then 'ultimas'
              else 'ok' end
$$;

create or replace function besta.public_site() returns jsonb
language sql stable security definer set search_path = besta, public as $$
  select jsonb_build_object(
    'gigs', coalesce((select jsonb_agg(besta.public_gig(g.id, g.doc) order by g.date)
      from besta.gigs g where besta.public_gig(g.id, g.doc) is not null), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'gigId', e.gig_id, 'name', e.doc->'name', 'description', e.doc->'description',
        'image', e.doc->'image', 'priceCents', e.doc->'priceCents', 'maxPerOrder', e.doc->'maxPerOrder',
        'salesEnabled', e.doc->'salesEnabled',
        'notice', e.doc->'notice', 'docs', e.doc->'docs',
        -- Nunca cuántas quedan: solo agotado / últimas / disponible, y si va rápido.
        'stock', besta.stock_level(f.free, (e.doc->>'capacity')::int),
        'selling', f.last24 >= greatest(10, ceil((e.doc->>'capacity')::int * 0.05)),
        'types', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'id', t->>'id', 'name', t->'name', 'priceCents', t->'priceCents', 'note', t->'note', 'notice', t->'notice', 'needsAdult', t->'needsAdult',
              'channel', t->'channel', 'active', true,
              'salesStart', t->'salesStart', 'salesEnd', t->'salesEnd',
              'stock', case when t ? 'limit' and t->>'limit' is not null
                        then besta.stock_level(greatest(0, least(f.free, (t->>'limit')::int - besta.type_taken(e.id, t->>'id'))), (t->>'limit')::int)
                        else besta.stock_level(f.free, (e.doc->>'capacity')::int) end)))
            from jsonb_array_elements(besta.event_types(e.doc)) t
            where coalesce((t->>'active')::boolean, true) and coalesce(t->>'channel', 'ambos') <> 'puerta'), '[]'::jsonb)))
      from besta.events e
      join besta.gigs g on g.id = e.gig_id
      cross join lateral (select greatest(0, (e.doc->>'capacity')::int - besta.taken_seats(e.id)) as free,
        coalesce((select sum((o.doc->>'qty')::int) from besta.orders o
          where o.event_id = e.id and o.status = 'pagado' and o.created_at > now() - interval '24 hours'), 0) as last24) f
      where g.published and jsonb_typeof(g.doc->'teaser') is distinct from 'object'), '[]'::jsonb),
    'products', coalesce((select jsonb_agg((p.doc - 'costCents') || jsonb_build_object('id', p.id))
      from besta.products p
      where coalesce((p.doc->>'published')::boolean, false)
        and not coalesce((p.doc->>'archived')::boolean, false)), '[]'::jsonb)
  )
$$;

grant execute on function besta.public_site() to anon, authenticated;

-- El cartel del bolo también es público (preview del enlace de compra y web).
-- En modo secreto no sale: puede desvelar lo que aún no se cuenta.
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
      || case when coalesce((doc->>'soldOut')::boolean, false) then '{"soldOut": true}'::jsonb else '{}'::jsonb end
      || case when coalesce(doc->>'event', '') <> '' then jsonb_build_object('event', doc->'event') else '{}'::jsonb end
      -- solo el mes: ni día ni hora (el día guardado es el último del mes)
      || case when coalesce((doc->>'dateTbc')::boolean, false) then '{"dateTbc": true, "time": "", "doors": null}'::jsonb else '{}'::jsonb end
  end
$$;
