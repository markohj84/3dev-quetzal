-- Diagnóstico de IA Express: lo que un prospecto contestó en /diagnostico, la
-- puntuación que salió de sus respuestas, el borrador del modelo y la versión
-- que revisó una persona. Lo escribe el servidor (service_role); lo lee y lo
-- revisa solo quien opera la plataforma.
create table diagnostics (
  id          uuid primary key default gen_random_uuid(),
  client_id   text not null,
  at          timestamptz not null default now(),
  contact     jsonb not null,
  answers     jsonb not null,
  result      jsonb not null,
  draft       jsonb,
  draft_error text,
  final       jsonb,
  status      text not null default 'nuevo' check (status in ('nuevo', 'revisado', 'enviado')),
  reviewed_at timestamptz
);
create index diagnostics_client_at on diagnostics (client_id, at desc);

alter table diagnostics enable row level security;
create policy "admin lee diagnósticos" on diagnostics for select to authenticated
  using (exists (select 1 from platform_admins p where p.user_id = (select auth.uid())));
create policy "admin revisa diagnósticos" on diagnostics for update to authenticated
  using (exists (select 1 from platform_admins p where p.user_id = (select auth.uid())))
  with check (exists (select 1 from platform_admins p where p.user_id = (select auth.uid())));

-- La revisión cambia solo su parte: las respuestas, la puntuación y el
-- borrador quedan como llegaron.
revoke insert, update, delete on diagnostics from anon, authenticated;
grant update (final, status, reviewed_at) on diagnostics to authenticated;

-- Mismo plazo de 12 meses que el aviso de privacidad promete para los leads.
create or replace function purge_expired() returns void
language sql
set search_path = public
as $$
  delete from messages where at < now() - interval '12 months';
  delete from usage where at < now() - interval '12 months';
  delete from leads where at < now() - interval '12 months';
  delete from diagnostics where at < now() - interval '12 months';
  delete from contacts where last_seen_at < now() - interval '12 months';
  update contacts set name = null, interest = null, left_contact = false
    where last_seen_at < now() - interval '90 days'
      and (name is not null or interest is not null or left_contact);
  delete from follow_ups where at < now() - interval '90 days';
$$;
revoke execute on function purge_expired() from public, anon, authenticated;
