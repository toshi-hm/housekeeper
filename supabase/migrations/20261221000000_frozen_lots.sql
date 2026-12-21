-- Planning estimates only; the original labelled expiry stays on the lot.
alter table public.categories
  add column freeze_days integer not null default 30 check (freeze_days between 1 and 3650),
  add column thaw_days integer not null default 2 check (thaw_days between 1 and 3650);
alter table public.item_lots
  add column frozen_at timestamptz,
  add column thawed_at timestamptz,
  add column freeze_days integer check (freeze_days between 1 and 3650),
  add column thaw_days integer check (thaw_days between 1 and 3650),
  add constraint lot_freezing_state check (
    (frozen_at is null and thawed_at is null and freeze_days is null and thaw_days is null)
    or (frozen_at is not null and freeze_days is not null and thaw_days is not null
        and (thawed_at is null or thawed_at >= frozen_at))
  ),
  add column effective_expiry_date date generated always as (
    case when thawed_at is not null then (thawed_at at time zone 'UTC')::date + thaw_days
         when frozen_at is not null then (frozen_at at time zone 'UTC')::date + freeze_days
         else expiry_date end
  ) stored;
alter table public.items add column frozen_lot_count integer not null default 0;

-- No lot FK: imports can replace old lots, but must retain history.
create table public.lot_freezing_events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  lot_id uuid not null,
  item_name text not null,
  action text not null check (action in ('frozen', 'thawed')),
  occurred_at timestamptz not null,
  original_expiry_date date,
  effective_expiry_date date,
  freeze_days integer not null,
  thaw_days integer not null
);
create index lot_freezing_events_household_lot_idx
  on public.lot_freezing_events(household_id, lot_id);
alter table public.lot_freezing_events enable row level security;
create policy lot_freezing_events_household_read on public.lot_freezing_events
  for select to authenticated
  using (household_id = (select private.current_household_id()));
create policy mfa_aal_required on public.lot_freezing_events
  as restrictive for all to authenticated
  using ((select private.mfa_access_allowed()))
  with check ((select private.mfa_access_allowed()));
revoke all on public.lot_freezing_events from anon, authenticated;
grant select on public.lot_freezing_events to authenticated;

-- The definer is needed only to append to the read-only audit table. It is a
-- trigger in the private schema, never a callable Data API endpoint.
create function private.record_lot_freezing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.frozen_at is distinct from old.frozen_at
     or new.thawed_at is distinct from old.thawed_at then
    insert into public.lot_freezing_events (
      household_id, lot_id, item_name, action, occurred_at, original_expiry_date,
      effective_expiry_date, freeze_days, thaw_days
    ) select new.household_id, new.id, i.name,
      case when new.thawed_at is null then 'frozen' else 'thawed' end,
      coalesce(new.thawed_at, new.frozen_at), new.expiry_date,
      new.effective_expiry_date, new.freeze_days, new.thaw_days
      from public.items i where i.id = new.item_id;
  end if;
  return new;
end;
$$;
revoke all on function private.record_lot_freezing() from public;
create trigger record_lot_freezing after update on public.item_lots
  for each row execute function private.record_lot_freezing();

-- All lot writers (consumption, undo, calendar, RPCs, imports) share the same
-- expiry aggregate, including server-side notification and menu readers.
create function private.set_item_effective_expiry() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Legacy lot-less items still support direct edits. For lot-backed items,
  -- ignore stale client aggregates and recompute under the item's row lock.
  if exists (select 1 from public.item_lots where item_id = new.id) then
    new.expiry_date := (
      select min(l.effective_expiry_date) from public.item_lots l
      where l.item_id = new.id and
        (greatest(l.units - case when l.opened_remaining is null then 0 else 1 end, 0)
          * new.content_amount + coalesce(l.opened_remaining, 0)) > 0
    );
    new.opened_at := (
      select min(l.opened_at) from public.item_lots l where l.item_id = new.id
        and l.frozen_at is null and l.opened_remaining is not null
        and (greatest(l.units - 1, 0) * new.content_amount + l.opened_remaining) > 0
    );
    new.frozen_lot_count := (
      select count(*) from public.item_lots l where l.item_id = new.id
        and l.frozen_at is not null and l.thawed_at is null
        and (greatest(l.units - case when l.opened_remaining is null then 0 else 1 end, 0)
          * new.content_amount + coalesce(l.opened_remaining, 0)) > 0
    );
  end if;
  return new;
end;
$$;
revoke all on function private.set_item_effective_expiry() from public;
create trigger set_item_effective_expiry
  before update of expiry_date, opened_at, frozen_lot_count, content_amount on public.items
  for each row execute function private.set_item_effective_expiry();

create function private.sync_lot_effective_expiry() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  update public.items set expiry_date = null, opened_at = null, frozen_lot_count = 0
    where id = coalesce(new.item_id, old.item_id);
  return null;
end;
$$;
revoke all on function private.sync_lot_effective_expiry() from public;
create trigger sync_lot_effective_expiry after insert or update or delete on public.item_lots
  for each row execute function private.sync_lot_effective_expiry();

create function public.set_lot_freezing(
  p_lot_id uuid, p_action text, p_expected_updated_at timestamptz,
  p_freeze_days integer, p_thaw_days integer
) returns public.item_lots
language plpgsql security invoker set search_path = '' as $$
declare v_lot public.item_lots; v_item public.items;
begin
  if p_action not in ('frozen', 'thawed') or p_action is null
    or p_freeze_days is null or p_freeze_days not between 1 and 3650
    or p_thaw_days is null or p_thaw_days not between 1 and 3650 then
    raise exception 'Invalid freezing input' using errcode = '22023';
  end if;
  select * into v_lot from public.item_lots where id = p_lot_id for update;
  if not found then raise exception 'Lot unavailable' using errcode = '42501'; end if;
  if v_lot.updated_at is distinct from p_expected_updated_at then
    raise exception 'Lot changed' using errcode = '40001';
  end if;
  select * into v_item from public.items where id = v_lot.item_id for update;
  if v_item.deleted_at is not null or coalesce(v_item.item_type,
      (select kind from public.categories where id = v_item.category_id), 'food') <> 'food'
    or (greatest(v_lot.units - case when v_lot.opened_remaining is null then 0 else 1 end, 0)
      * v_item.content_amount + coalesce(v_lot.opened_remaining, 0)) <= 0 then
    raise exception 'No food stock' using errcode = '22023';
  end if;
  if (p_action = 'frozen' and v_lot.frozen_at is not null and v_lot.thawed_at is null)
    or (p_action = 'thawed' and (v_lot.frozen_at is null or v_lot.thawed_at is not null)) then
    raise exception 'Invalid freezing transition' using errcode = '40001';
  end if;
  update public.item_lots set
    frozen_at = case when p_action = 'frozen' then clock_timestamp() else frozen_at end,
    thawed_at = case when p_action = 'thawed' then clock_timestamp() else null end,
    freeze_days = case when p_action = 'frozen' then p_freeze_days else freeze_days end,
    thaw_days = p_thaw_days, updated_at = clock_timestamp()
  where id = p_lot_id returning * into v_lot;
  return v_lot;
end;
$$;
revoke all on function public.set_lot_freezing(uuid, text, timestamptz, integer, integer) from public, anon;
grant execute on function public.set_lot_freezing(uuid, text, timestamptz, integer, integer) to authenticated;
