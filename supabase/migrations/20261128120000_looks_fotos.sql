-- =========================================================
-- Estilos de foto de la banda (besta.looks): visuales → fotos.
-- Solo se guardan los ajustes de cada estilo (un JSON pequeño);
-- las fotos se revelan en el navegador y nunca se suben.
-- Los ve y los cambia quien tiene el módulo «visuales».
-- Idempotente: se puede volver a lanzar.
-- =========================================================

create table if not exists besta.looks (
  id          text primary key,
  doc         jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  legacy      jsonb
);

drop trigger if exists looks_touch on besta.looks;
create trigger looks_touch before update on besta.looks for each row execute function besta.touch();

grant select, insert, update, delete on besta.looks to authenticated;
grant all on besta.looks to service_role;

alter table besta.looks enable row level security;
drop policy if exists looks_scope on besta.looks;
create policy looks_scope on besta.looks for all to authenticated using (besta.can('visuales')) with check (besta.can('visuales'));

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'besta' and tablename = 'looks') then
    alter publication supabase_realtime add table besta.looks;
  end if;
end $$;

-- patch_doc: igual que antes, con looks en la lista.
create or replace function besta.patch_doc(tbl text, row_id text, patch jsonb) returns void
language plpgsql security invoker set search_path = besta, public as $$
declare n int;
begin
  if tbl not in ('members','gigs','events','orders','tickets','songs','setlists','ideas','riders',
                 'quotes','leads','products','moves','requests','subscribers',
                 'expenses','incomes','settlements','audit','categories','settings','looks') then
    raise exception 'Colección desconocida: %', tbl;
  end if;
  execute format(
    'update besta.%I set doc = (doc - array(select k from jsonb_each($1) as e(k, v) where v = ''null''::jsonb))'
    ' || (select coalesce(jsonb_object_agg(k, v), ''{}''::jsonb) from jsonb_each($1) as e(k, v) where v <> ''null''::jsonb)'
    ' where id = $2', tbl) using patch, row_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No existe % %', tbl, row_id; end if;
end $$;
