-- bulk_consume_items used to remove the consumed lots. Purchase history lives on
-- item_lots (unit_price * purchased_units), so consuming an item in bulk took its
-- purchase out of monthly spending, the budget banner, store prices and the
-- history CSV. Keep the lots and only empty them, as consuming one lot already
-- does (same data loss as #1389). Lots removed by earlier calls cannot be restored.
--
-- Everything else is unchanged from 20261005000001.

create or replace function public.bulk_consume_items(p_item_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_household_id uuid := private.current_household_id();
  v_now timestamptz := clock_timestamp();
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_item_ids is null or array_length(p_item_ids, 1) is null then
    return;
  end if;

  with computed as (
    select
      lot.item_id,
      lot.units,
      lot.opened_remaining,
      item.content_unit,
      round(
        (case
          when lot.opened_remaining is not null
            then greatest(0, lot.units - 1) * item.content_amount + lot.opened_remaining
          else lot.units * item.content_amount
        end)::numeric,
        2
      ) as delta_amount
    from public.item_lots as lot
    join public.items as item on item.id = lot.item_id
    where lot.item_id = any (p_item_ids)
      and item.household_id = v_household_id
  )
  insert into public.consumption_logs (
    user_id, item_id, delta_amount, delta_unit,
    units_before, units_after, opened_remaining_before, opened_remaining_after
  )
  select v_user_id, item_id, delta_amount, content_unit, units, 0, opened_remaining, null
  from computed
  where delta_amount > 0;

  update public.item_lots as lot
    set units = 0,
        opened_remaining = null,
        opened_at = null,
        updated_at = v_now
    from public.items as item
    where lot.item_id = item.id
      and lot.item_id = any (p_item_ids)
      and item.household_id = v_household_id
      and (lot.units > 0 or lot.opened_remaining is not null);

  update public.items as item
    set units = 0,
        opened_remaining = null,
        opened_at = null,
        expiry_date = null,
        updated_at = v_now
    where item.id = any (p_item_ids)
      and item.household_id = v_household_id;
end;
$$;

revoke all on function public.bulk_consume_items(uuid[]) from public;
grant execute on function public.bulk_consume_items(uuid[]) to authenticated;
