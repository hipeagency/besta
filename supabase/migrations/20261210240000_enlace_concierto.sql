-- Enlace de compra de cada concierto (besta.es/concierto/<evento>/), vivo
-- desde que se crea la venta:
--   · bolo publicado (y no en secreto): se compra y sale en la web.
--   · «venta privada» (gig.doc.privateSale): se compra con el enlace, pero
--     no sale en la web.
--   · ni una cosa ni otra: el enlace existe pero solo dice «próximamente»
--     (con cuenta atrás si la venta tiene fecha). No cuenta nada del bolo.

-- Lo público de un evento a la venta: igual que en public_site, sin números.
create or replace function besta.public_event_doc(e_id text, e_gig text, e_doc jsonb) returns jsonb
language sql stable security definer set search_path = besta, public as $$
  select jsonb_build_object(
    'id', e_id, 'gigId', e_gig, 'name', e_doc->'name', 'description', e_doc->'description',
    'image', e_doc->'image', 'priceCents', e_doc->'priceCents', 'maxPerOrder', e_doc->'maxPerOrder',
    'salesEnabled', e_doc->'salesEnabled',
    'notice', e_doc->'notice', 'docs', e_doc->'docs',
    -- Nunca cuántas quedan: solo agotado / últimas / disponible, y si va rápido.
    'stock', besta.stock_level(f.free, (e_doc->>'capacity')::int),
    'selling', f.last24 >= greatest(10, ceil((e_doc->>'capacity')::int * 0.05)),
    'types', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', t->>'id', 'name', t->'name', 'priceCents', t->'priceCents', 'note', t->'note', 'notice', t->'notice', 'needsAdult', t->'needsAdult',
          'channel', t->'channel', 'active', true,
          'salesStart', t->'salesStart', 'salesEnd', t->'salesEnd',
          'stock', case when t ? 'limit' and t->>'limit' is not null
                    then besta.stock_level(greatest(0, least(f.free, (t->>'limit')::int - besta.type_taken(e_id, t->>'id'))), (t->>'limit')::int)
                    else besta.stock_level(f.free, (e_doc->>'capacity')::int) end)))
        from jsonb_array_elements(besta.event_types(e_doc)) t
        where coalesce((t->>'active')::boolean, true) and coalesce(t->>'channel', 'ambos') <> 'puerta'), '[]'::jsonb))
  from (select greatest(0, (e_doc->>'capacity')::int - besta.taken_seats(e_id)) as free,
          coalesce((select sum((o.doc->>'qty')::int) from besta.orders o
            where o.event_id = e_id and o.status = 'pagado' and o.created_at > now() - interval '24 hours'), 0) as last24) f
$$;
revoke execute on function besta.public_event_doc(text, text, jsonb) from public, anon, authenticated;

create or replace function besta.public_site() returns jsonb
language sql stable security definer set search_path = besta, public as $$
  select jsonb_build_object(
    'gigs', coalesce((select jsonb_agg(besta.public_gig(g.id, g.doc) order by g.date)
      from besta.gigs g where besta.public_gig(g.id, g.doc) is not null), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(besta.public_event_doc(e.id, e.gig_id, e.doc))
      from besta.events e
      join besta.gigs g on g.id = e.gig_id
      where g.published and jsonb_typeof(g.doc->'teaser') is distinct from 'object'), '[]'::jsonb),
    'products', coalesce((select jsonb_agg((p.doc - 'costCents') || jsonb_build_object('id', p.id))
      from besta.products p
      where coalesce((p.doc->>'published')::boolean, false)
        and not coalesce((p.doc->>'archived')::boolean, false)), '[]'::jsonb)
  )
$$;
grant execute on function besta.public_site() to anon, authenticated;

-- La venta (checkout) se abre para bolos públicos y para los de venta privada.
create or replace function besta.event_is_public(ev text) returns boolean
language sql stable security definer set search_path = besta, public as $$
  select exists (select 1 from besta.events e join besta.gigs g on g.id = e.gig_id
                 where e.id = ev and coalesce(g.doc->>'status', '') <> 'cancelado'
                   and ((g.published and jsonb_typeof(g.doc->'teaser') is distinct from 'object')
                        or coalesce((g.doc->>'privateSale')::boolean, false)))
$$;
revoke execute on function besta.event_is_public(text) from public, anon, authenticated;
grant execute on function besta.event_is_public(text) to service_role;

-- Lo que enseña el enlace. state: venta · proximamente · cancelado (null: no existe).
-- opensAt: cuándo empieza la venta online (para la cuenta atrás), si se sabe.
create or replace function besta.public_event(ev text) returns jsonb
language sql stable security definer set search_path = besta, public as $$
  select case
    when x.cancelled then jsonb_build_object('state', 'cancelado')
    when x.listed or x.private then jsonb_strip_nulls(jsonb_build_object(
      'state', case when x.sales then 'venta' else 'proximamente' end,
      'private', x.private and not x.listed,
      'opensAt', x.opens_at,
      -- Venta privada sin publicar: el bolo entero (sin lo interno), como si estuviera publicado.
      'gig', besta.public_gig(x.gid, case when x.listed then x.gd else (x.gd - 'teaser') || '{"published": true}'::jsonb end),
      'event', besta.public_event_doc(x.eid, x.gid, x.ed)))
    else jsonb_strip_nulls(jsonb_build_object('state', 'proximamente', 'hidden', true,
      'opensAt', case when x.sales then x.opens_at end))
  end
  from (
    select e.id as eid, e.doc as ed, g.id as gid, g.doc as gd,
      coalesce(g.doc->>'status', '') = 'cancelado' as cancelled,
      (g.published and jsonb_typeof(g.doc->'teaser') is distinct from 'object') as listed,
      coalesce((g.doc->>'privateSale')::boolean, false) as private,
      coalesce((e.doc->>'salesEnabled')::boolean, false) as sales,
      (select min(t->>'salesStart') from jsonb_array_elements(besta.event_types(e.doc)) t
        where coalesce((t->>'active')::boolean, true) and coalesce(t->>'channel', 'ambos') <> 'puerta'
          and t->>'salesStart' is not null and (t->>'salesStart')::timestamptz > now()) as opens_at
    from besta.events e join besta.gigs g on g.id = e.gig_id
    where e.id = ev
  ) x
$$;
revoke execute on function besta.public_event(text) from public;
grant execute on function besta.public_event(text) to anon, authenticated;
