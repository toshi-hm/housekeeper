-- #1447: freeze or thaw only some units of a lot by splitting it in one transaction.

-- The purchase a split lot came from (the first lot's id). Null = never split.
-- No FK: the first lot may be removed while its split lots remain.
alter table public.item_lots add column origin_lot_id uuid;
alter table public.lot_freezing_events add column origin_lot_id uuid;

create or replace function private.record_lot_freezing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.frozen_at is distinct from old.frozen_at
     or new.thawed_at is distinct from old.thawed_at then
    insert into public.lot_freezing_events (
      household_id, lot_id, origin_lot_id, item_name, action, occurred_at,
      original_expiry_date, effective_expiry_date, freeze_days, thaw_days
    ) select new.household_id, new.id, coalesce(new.origin_lot_id, new.id), i.name,
      case when new.thawed_at is null then 'frozen' else 'thawed' end,
      coalesce(new.thawed_at, new.frozen_at), new.expiry_date,
      new.effective_expiry_date, new.freeze_days, new.thaw_days
      from public.items i where i.id = new.item_id;
  end if;
  return new;
end;
$$;

-- purchased_units is immutable for clients (item_lots_preserve_purchased_units).
-- Only the split below sets this transaction-local value. The trigger name sorts
-- after the preserving trigger, so it runs last whatever that function does.
create function private.apply_split_purchased_units() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_units text := current_setting('housekeeper.lot_split_purchased_units', true);
begin
  if v_units <> '' then new.purchased_units := v_units::integer; end if;
  return new;
end;
$$;
revoke all on function private.apply_split_purchased_units() from public;
create trigger item_lots_split_purchased_units
  before insert or update of purchased_units on public.item_lots
  for each row execute function private.apply_split_purchased_units();

-- Definer because clients may only read the history. It bypasses RLS, so it
-- checks MFA, the household and that the target was really split from the source.
create function private.copy_lot_freezing_events(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.current_household_id();
begin
  if not private.mfa_access_allowed() or not exists (
    select 1 from public.item_lots source
    join public.item_lots target on target.origin_lot_id = coalesce(source.origin_lot_id, source.id)
      and target.item_id = source.item_id and target.household_id = source.household_id
    where source.id = p_from and target.id = p_to and source.id <> target.id
      and source.household_id = v_household
  ) or exists (select 1 from public.lot_freezing_events where lot_id = p_to) then
    raise exception 'Lot unavailable' using errcode = '42501';
  end if;
  insert into public.lot_freezing_events (
    household_id, lot_id, origin_lot_id, item_name, action, occurred_at,
    original_expiry_date, effective_expiry_date, freeze_days, thaw_days
  ) select household_id, p_to, coalesce(origin_lot_id, lot_id), item_name, action, occurred_at,
    original_expiry_date, effective_expiry_date, freeze_days, thaw_days
    from public.lot_freezing_events where lot_id = p_from and household_id = v_household;
end;
$$;
revoke all on function private.copy_lot_freezing_events(uuid, uuid) from public, anon;
grant execute on function private.copy_lot_freezing_events(uuid, uuid) to authenticated;

-- Splits p_units sealed units into a new lot and freezes or thaws only that lot.
-- An opened unit always stays on the original lot. A replay carries a stale
-- p_expected_updated_at, so the row lock plus that check prevents a second split.
create function public.set_partial_lot_freezing(
  p_lot_id uuid, p_action text, p_expected_updated_at timestamptz,
  p_freeze_days integer, p_thaw_days integer, p_units integer
) returns public.item_lots
language plpgsql security invoker set search_path = '' as $$
declare
  v_lot public.item_lots;
  v_new public.item_lots;
  v_origin uuid;
  v_moved integer;
begin
  select * into v_lot from public.item_lots where id = p_lot_id for update;
  if not found then raise exception 'Lot unavailable' using errcode = '42501'; end if;
  if v_lot.updated_at is distinct from p_expected_updated_at then
    raise exception 'Lot changed' using errcode = '40001';
  end if;
  if p_units is null or p_units < 1 or p_units >= v_lot.units then
    raise exception 'Invalid unit count' using errcode = '22023';
  end if;
  v_origin := coalesce(v_lot.origin_lot_id, v_lot.id);
  -- Consumed units stay with the original lot; the two parts always add up.
  v_moved := least(p_units, v_lot.purchased_units);

  perform set_config('housekeeper.lot_split_purchased_units', (v_lot.purchased_units - v_moved)::text, true);
  update public.item_lots
    set units = units - p_units, purchased_units = v_lot.purchased_units - v_moved
    where id = v_lot.id;

  perform set_config('housekeeper.lot_split_purchased_units', v_moved::text, true);
  insert into public.item_lots (
    user_id, household_id, item_id, units, purchased_units, unit_price, purchase_date,
    expiry_date, store_name, frozen_at, thawed_at, freeze_days, thaw_days, origin_lot_id, created_at
  ) values (
    v_lot.user_id, v_lot.household_id, v_lot.item_id, p_units, v_moved, v_lot.unit_price,
    v_lot.purchase_date, v_lot.expiry_date, v_lot.store_name, v_lot.frozen_at, v_lot.thawed_at,
    v_lot.freeze_days, v_lot.thaw_days, v_origin,
    -- Lots are ordered by created_at; one microsecond keeps that order stable.
    v_lot.created_at + interval '1 microsecond'
      * (1 + (select count(*) from public.item_lots where origin_lot_id = v_origin))
  ) returning * into v_new;
  perform set_config('housekeeper.lot_split_purchased_units', '', true);

  perform private.copy_lot_freezing_events(v_lot.id, v_new.id);
  -- Validates the durations, food stock and transition; an error undoes the split.
  return public.set_lot_freezing(v_new.id, p_action, v_new.updated_at, p_freeze_days, p_thaw_days);
end;
$$;
revoke all on function public.set_partial_lot_freezing(uuid, text, timestamptz, integer, integer, integer) from public, anon;
grant execute on function public.set_partial_lot_freezing(uuid, text, timestamptz, integer, integer, integer) to authenticated;
