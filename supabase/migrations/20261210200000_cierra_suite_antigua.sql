-- Cierra lo que dejó abierto la suite antigua (public.*), que la v2 ya no usa.
-- No borra datos: solo quita el acceso desde la web. La service role
-- (scripts/migrate-legacy.mjs, panel de Supabase) sigue pudiendo leerlo.

-- 1) Bucket "audio": privado y sin reglas. Las demos de composition/ dejan de
--    poder listarse y descargarse sin sesión. La v2 guarda el audio en "musica".
update storage.buckets set public = false where id = 'audio';

drop policy if exists "audio public read"        on storage.objects;
drop policy if exists "audio auth insert"        on storage.objects;
drop policy if exists "audio auth update"        on storage.objects;
drop policy if exists "audio auth delete"        on storage.objects;
drop policy if exists "composition_audio_read"   on storage.objects;
drop policy if exists "composition_audio_insert" on storage.objects;
drop policy if exists "composition_audio_update" on storage.objects;
drop policy if exists "composition_audio_delete" on storage.objects;

-- 2) Tablas antiguas: fuera todas sus reglas y permisos para anon/authenticated.
--    Con RLS activo y sin reglas, nadie entra por la API.
do $$
declare
  t record;
  p record;
begin
  for t in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and (c.relname like 'finance\_%' or c.relname like 'merch\_%'
           or c.relname like 'composition\_%'
           or c.relname in ('booking_quotes', 'rider_docs'))
  loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t.relname loop
      execute format('drop policy %I on public.%I', p.policyname, t.relname);
    end loop;
    execute format('alter table public.%I enable row level security', t.relname);
    execute format('revoke all on public.%I from anon, authenticated', t.relname);
  end loop;
end $$;
