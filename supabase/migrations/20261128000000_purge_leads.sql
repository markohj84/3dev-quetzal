-- Los leads también vencen a los 12 meses: el aviso de privacidad promete ese
-- plazo para lo que la persona nos dejó, y eran lo único que nunca se borraba.
create or replace function purge_expired() returns void
language sql
set search_path = public
as $$
  delete from messages where at < now() - interval '12 months';
  delete from usage where at < now() - interval '12 months';
  delete from leads where at < now() - interval '12 months';
  delete from contacts where last_seen_at < now() - interval '12 months';
  update contacts set name = null, interest = null, left_contact = false
    where last_seen_at < now() - interval '90 days'
      and (name is not null or interest is not null or left_contact);
  delete from follow_ups where at < now() - interval '90 days';
$$;
revoke execute on function purge_expired() from public, anon, authenticated;
