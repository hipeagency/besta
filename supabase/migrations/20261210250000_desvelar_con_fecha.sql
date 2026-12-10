-- Desvelar un bolo a una hora (gig.doc.revealAt): de «oculto» o «por desvelar»
-- pasa solo a «en la web» (publicado, sin teaser). Cada 5 minutos; el cambio
-- en besta.gigs dispara la recompilación de la web (gigs_rebuild_web).
create or replace function besta.reveal_due() returns integer
language sql security definer set search_path = besta, public as $$
  with done as (
    update besta.gigs
       set doc = (doc - 'teaser' - 'revealAt') || '{"published": true}'::jsonb
     where doc ? 'revealAt'
       and (doc->>'revealAt')::timestamptz <= now()
       and coalesce(doc->>'status', '') <> 'cancelado'
    returning 1)
  select count(*)::int from done
$$;
revoke execute on function besta.reveal_due() from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname = 'besta-desvelar';
select cron.schedule('besta-desvelar', '*/5 * * * *', $$ select besta.reveal_due() $$);
