-- An item restored after auto-archiving was archived again the next time the dashboard opened,
-- because the RPC only looks at dates. Remember the expiry date the item had when it was restored
-- and leave it alone until that date changes.
alter table public.items add column if not exists auto_archive_dismissed_expiry date;

comment on column public.items.auto_archive_dismissed_expiry is
  'expiry_date at the time the item was last restored; auto-archive skips the item while it is unchanged';

-- A trigger covers every way back: the archived list, the toast undo and undo_auto_archive().
create or replace function public.remember_restored_item_expiry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.deleted_at is not null and new.deleted_at is null then
    new.auto_archive_dismissed_expiry := new.expiry_date;
  end if;
  return new;
end;
$$;

revoke execute on function public.remember_restored_item_expiry() from public, anon, authenticated;

drop trigger if exists items_remember_restored_expiry on public.items;
create trigger items_remember_restored_expiry
  before update of deleted_at on public.items
  for each row execute function public.remember_restored_item_expiry();

create or replace function public.auto_archive_expired_items()
returns table(id uuid, archived_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_household_id uuid := private.current_household_id();
  v_after_days integer;
  v_timezone text;
  v_today date;
  v_archived_at timestamptz := clock_timestamp();
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select settings.auto_archive_after_days
    into v_after_days
    from public.user_settings as settings
    where settings.user_id = v_user_id;

  if v_after_days is null then
    return;
  end if;

  select prefs.timezone
    into v_timezone
    from public.notification_preferences as prefs
    where prefs.user_id = v_user_id;

  begin
    v_today := (v_archived_at at time zone coalesce(v_timezone, 'Asia/Tokyo'))::date;
  exception when others then
    v_today := (v_archived_at at time zone 'Asia/Tokyo')::date;
  end;

  return query
    update public.items as item
      set deleted_at = v_archived_at,
          updated_at = v_archived_at
      where item.household_id = v_household_id
        and item.deleted_at is null
        and item.units > 0
        and item.expiry_date is not null
        and item.expiry_date <= v_today - v_after_days
        and item.auto_archive_dismissed_expiry is distinct from item.expiry_date
        and not exists (
              select 1 from public.item_lots as lot
                where lot.item_id = item.id
                  and (lot.units > 0 or coalesce(lot.opened_remaining, 0) > 0)
                  and (lot.effective_expiry_date is null
                       or lot.effective_expiry_date > v_today - v_after_days)
            )
        and coalesce(
              item.item_type,
              (select category.kind from public.categories as category
                where category.id = item.category_id),
              'food'
            ) <> 'daily_goods'
      returning item.id, v_archived_at;
end;
$$;
