-- Límite de peticiones para lo público (comprar, formularios): frena a un bot
-- que aparta plazas sin pagar o usa los formularios para mandar spam.
-- Solo se guarda un hash (IP o email con sal), nunca el dato en claro, y se
-- borra solo al día siguiente.
create table if not exists besta.rate_hits (
  key_hash text not null,
  at timestamptz not null default now()
);
create index if not exists rate_hits_key_at on besta.rate_hits (key_hash, at);
alter table besta.rate_hits enable row level security;
-- Las reglas por defecto del esquema la abren a authenticated: aquí no.
revoke all on besta.rate_hits from anon, authenticated;

-- true = adelante (y cuenta); false = ya ha llegado al tope en la ventana.
create or replace function besta.rate_hit(key_hash text, max_hits int, win_secs int)
returns boolean language plpgsql security definer set search_path = besta, pg_temp as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(rate_hit.key_hash));
  select count(*) into n from besta.rate_hits r
   where r.key_hash = rate_hit.key_hash and r.at > now() - make_interval(secs => win_secs);
  if n >= max_hits then return false; end if;
  insert into besta.rate_hits (key_hash) values (rate_hit.key_hash);
  if random() < 0.02 then delete from besta.rate_hits where at < now() - interval '1 day'; end if;
  return true;
end $$;
revoke all on function besta.rate_hit(text, int, int) from public, anon, authenticated;
grant execute on function besta.rate_hit(text, int, int) to service_role;
