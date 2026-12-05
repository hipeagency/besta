-- =========================================================
-- Estudio (música → estudio): maquetas con pistas, efectos y mezcla.
-- besta.studio guarda el documento de cada maqueta (StudioSession en
-- src/data/types.ts). El audio va al bucket privado «musica», bajo
-- estudio/…, y cada navegador se lo guarda en caché.
-- Los músicos lo tienen por defecto, como composición.
-- Idempotente: se puede volver a lanzar.
-- =========================================================

create table if not exists besta.studio (
  id          text primary key,
  doc         jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  legacy      jsonb
);

drop trigger if exists studio_touch on besta.studio;
create trigger studio_touch before update on besta.studio for each row execute function besta.touch();

grant select, insert, update, delete on besta.studio to authenticated;
grant all on besta.studio to service_role;

alter table besta.studio enable row level security;
drop policy if exists studio_scope on besta.studio;
create policy studio_scope on besta.studio for all to authenticated using (besta.can('estudio')) with check (besta.can('estudio'));

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'besta' and tablename = 'studio') then
    alter publication supabase_realtime add table besta.studio;
  end if;
end $$;

-- Músico: también estudio (el mismo reparto que src/suite/nav.ts).
create or replace function besta.role_scopes(r text) returns text[]
language sql immutable as $$
  select case r
    when 'musico' then array['inicio','ensayos','composicion','estudio','bolos','rider']
    when 'staff'  then array['inicio','entradas','puerta','merch']
    else array[]::text[]
  end
$$;

-- El audio de las maquetas va al bucket «musica», como las demos.
drop policy if exists besta_musica on storage.objects;
create policy besta_musica on storage.objects for all to authenticated
  using (bucket_id = 'musica' and (besta.can('ensayos') or besta.can('composicion') or besta.can('estudio')))
  with check (bucket_id = 'musica' and (besta.can('ensayos') or besta.can('composicion') or besta.can('estudio')));

-- patch_doc: igual que antes, con studio en la lista.
create or replace function besta.patch_doc(tbl text, row_id text, patch jsonb) returns void
language plpgsql security invoker set search_path = besta, public as $$
declare n int;
begin
  if tbl not in ('members','gigs','events','orders','tickets','songs','setlists','ideas','riders',
                 'quotes','leads','products','moves','requests','subscribers',
                 'expenses','incomes','settlements','audit','categories','settings','looks','studio') then
    raise exception 'Colección desconocida: %', tbl;
  end if;
  execute format(
    'update besta.%I set doc = (doc - array(select k from jsonb_each($1) as e(k, v) where v = ''null''::jsonb))'
    ' || (select coalesce(jsonb_object_agg(k, v), ''{}''::jsonb) from jsonb_each($1) as e(k, v) where v <> ''null''::jsonb)'
    ' where id = $2', tbl) using patch, row_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No existe % %', tbl, row_id; end if;
end $$;

-- Preajustes de efectos de la banda: el documento «estudio» de settings.
-- Quien tiene el estudio puede guardarlos aunque no tenga bolos.
drop policy if exists settings_estudio on besta.settings;
create policy settings_estudio on besta.settings for all to authenticated
  using (id = 'estudio' and besta.can('estudio')) with check (id = 'estudio' and besta.can('estudio'));
