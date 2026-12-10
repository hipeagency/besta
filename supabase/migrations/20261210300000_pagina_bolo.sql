-- Página pública de cada bolo (besta.es/bolo/<id>/): la info, el cartel y
-- cómo entrar (entradas, enlace externo o entrada gratuita). Solo bolos en la
-- web y no en secreto (un secreto se vería por su id).
create or replace function besta.public_gig_page(gid text) returns jsonb
language sql stable security definer set search_path = besta, public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'gig', besta.public_gig(g.id, g.doc),
    'eventId', (select e.id from besta.events e where e.gig_id = g.id order by e.id limit 1)))
  from besta.gigs g
  where g.id = gid and g.published and jsonb_typeof(g.doc->'teaser') is distinct from 'object'
    and coalesce(g.doc->>'status', '') <> 'cancelado'
$$;
revoke execute on function besta.public_gig_page(text) from public;
grant execute on function besta.public_gig_page(text) to anon, authenticated;
