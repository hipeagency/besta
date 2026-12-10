-- Las entradas «solo taquilla» también salen en la web (sin poder comprarlas):
-- así se ve que online sale más barato. Nada más cambia: make_order sigue sin
-- venderlas online («solo se vende en taquilla»).
create or replace function besta.public_event_doc(e_id text, e_gig text, e_doc jsonb) returns jsonb
language sql stable security definer set search_path = besta, public as $$
  select jsonb_strip_nulls(jsonb_build_object(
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
          -- Las de taquilla salen (para ver la diferencia de precio) pero no se venden aquí: sin stock.
          'stock', case when t->>'channel' = 'puerta' then null when t ? 'limit' and t->>'limit' is not null
                    then besta.stock_level(greatest(0, least(f.free, (t->>'limit')::int - besta.type_taken(e_id, t->>'id'))), (t->>'limit')::int)
                    else besta.stock_level(f.free, (e_doc->>'capacity')::int) end)))
        from jsonb_array_elements(besta.event_types(e_doc)) t
        where coalesce((t->>'active')::boolean, true)), '[]'::jsonb)))
  from (select greatest(0, (e_doc->>'capacity')::int - besta.taken_seats(e_id)) as free,
          coalesce((select sum((o.doc->>'qty')::int) from besta.orders o
            where o.event_id = e_id and o.status = 'pagado' and o.created_at > now() - interval '24 hours'), 0) as last24) f
$$;
revoke execute on function besta.public_event_doc(text, text, jsonb) from public, anon, authenticated;
