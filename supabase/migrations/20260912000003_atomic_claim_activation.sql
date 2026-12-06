-- Atomic activation claim with row-level locking on the parent licence.
--
-- The previous record_activation() only reported whether a row was inserted;
-- /v1/licence/activate then ran listActivations() and deleteActivation() in
-- separate round trips, leaving a TOCTOU window where concurrent requests for
-- the last free seat could both fail or leak a seat, and /v1/licence/refresh
-- bypassed max_seats entirely.
--
-- Locking the licences row FOR UPDATE serialises seat claims per licence key
-- and enforces max_seats in a single database transaction.
create or replace function public.claim_activation (
  p_licence_key varchar(64),
  p_fingerprint varchar(128),
  p_app_version varchar(32) default null
)
returns table (
  outcome text,
  licence_status text,
  max_seats integer,
  seat_count integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status varchar(16);
  v_max_seats integer;
  v_seat_count integer;
begin
  select l.status, l.max_seats
  into v_status, v_max_seats
  from licences l
  where l.licence_key = p_licence_key
  for update;

  if not found then
    return query select 'not_found'::text, null::text, 0, 0;
    return;
  end if;

  if v_status <> 'active' then
    return query select 'inactive'::text, v_status::text, v_max_seats, 0;
    return;
  end if;

  update activations
  set app_version = coalesce(p_app_version, activations.app_version),
      last_seen   = now()
  where licence_key = p_licence_key
    and fingerprint = p_fingerprint;

  if found then
    select count(*)::integer into v_seat_count
    from activations
    where licence_key = p_licence_key;

    return query select 'existing'::text, v_status::text, v_max_seats, v_seat_count;
    return;
  end if;

  select count(*)::integer into v_seat_count
  from activations
  where licence_key = p_licence_key;

  if v_seat_count >= v_max_seats then
    return query select 'limit_reached'::text, v_status::text, v_max_seats, v_seat_count;
    return;
  end if;

  insert into activations (licence_key, fingerprint, app_version)
  values (p_licence_key, p_fingerprint, p_app_version);

  return query select 'created'::text, v_status::text, v_max_seats, v_seat_count + 1;
end;
$$;

revoke all on function public.claim_activation(varchar, varchar, varchar) from public;
revoke all on function public.claim_activation(varchar, varchar, varchar) from anon, authenticated;
grant execute on function public.claim_activation(varchar, varchar, varchar) to service_role;
