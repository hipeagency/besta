-- Avisos de la sala (menores, acceso, DNI…) y documentos para descargar
-- (autorización de menores, normas…), por evento y por tipo de entrada.
-- Van en el doc del evento; aquí solo se dejan ver en la web pública.
-- needsAdult (tipo): entrada de menor que solo se vende junto a otra de adulto.
-- get_order ya devuelve el doc entero del evento: «mis entradas» los ve.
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
        'free', f.free,
        'types', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'id', t->>'id', 'name', t->'name', 'priceCents', t->'priceCents', 'note', t->'note', 'notice', t->'notice', 'needsAdult', t->'needsAdult',
              'channel', t->'channel', 'active', true,
              'salesStart', t->'salesStart', 'salesEnd', t->'salesEnd',
              'free', case when t ? 'limit' and t->>'limit' is not null
                        then greatest(0, least(f.free, (t->>'limit')::int - besta.type_taken(e.id, t->>'id')))
                        else f.free end)))
            from jsonb_array_elements(besta.event_types(e.doc)) t
            where coalesce((t->>'active')::boolean, true) and coalesce(t->>'channel', 'ambos') <> 'puerta'), '[]'::jsonb)))
      from besta.events e
      join besta.gigs g on g.id = e.gig_id
      cross join lateral (select greatest(0, (e.doc->>'capacity')::int - besta.taken_seats(e.id)) as free) f
      where g.published and jsonb_typeof(g.doc->'teaser') is distinct from 'object'), '[]'::jsonb),
    'products', coalesce((select jsonb_agg((p.doc - 'costCents') || jsonb_build_object('id', p.id))
      from besta.products p
      where coalesce((p.doc->>'published')::boolean, false)
        and not coalesce((p.doc->>'archived')::boolean, false)), '[]'::jsonb)
  )
$$;

grant execute on function besta.public_site() to anon, authenticated;
