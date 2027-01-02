-- #1619: scheduled delivery attempts, separate from user-visible failure history.
-- Only the service-side sender can access this transient bookkeeping.
create table public.scheduled_notification_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null check (notification_type in ('expiry', 'low_stock')),
  local_date date not null,
  notify_hour smallint not null check (notify_hour between 0 and 23),
  timezone text not null,
  last_attempt_hour smallint not null check (last_attempt_hour between 0 and 23),
  state text not null check (state in ('in_flight', 'failed', 'completed')),
  item_keys text[] not null,
  -- Expiry is once per day, whereas low-stock follows the user-selected
  -- schedule and its existing per-item transition claims.
  schedule_key text not null,
  primary key (user_id, notification_type, local_date, schedule_key),
  check (schedule_key = case when notification_type = 'expiry' then 'expiry'
    else notify_hour::text || ':' || timezone end),
  check (last_attempt_hour between notify_hour and least(23, notify_hour + 2))
);

alter table public.scheduled_notification_attempts enable row level security;
revoke all on public.scheduled_notification_attempts from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.scheduled_notification_attempts to service_role;

-- Atomically reserve an exact-hour send, or a failed send within the two
-- following local hours on the same day. Intersect with current eligibility
-- so new items (or new notification categories) never enter a retry.
create function public.claim_scheduled_notification_attempt(
  p_user_id uuid, p_type text, p_date date, p_notify_hour integer,
  p_hour integer, p_timezone text, p_item_keys text[]
) returns text[]
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed text[];
begin
  if p_hour < p_notify_hour or p_hour > least(23, p_notify_hour + 2)
    or cardinality(p_item_keys) = 0 then
    return null;
  end if;

  -- Serialize even distinct settings keys. The subsequent statement sees
  -- the prior committed reservation, including an unknown delivery.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_user_id::text || ':' || p_type || ':' || p_date::text, 0
  ));

  -- Retain only the recent bookkeeping for this actively notifying user/type.
  delete from public.scheduled_notification_attempts
  where user_id = p_user_id and notification_type = p_type and local_date < p_date - 7;

  if p_hour = p_notify_hour then
    -- A changed low-stock schedule may send newly eligible items, but not
    -- items whose earlier delivery outcome is still unknown on this date.
    if p_type = 'low_stock' then
      p_item_keys := array(
        select unnest(p_item_keys)
        except
        select unnest(a.item_keys) from public.scheduled_notification_attempts as a
        where a.user_id = p_user_id and a.notification_type = p_type
          and a.local_date = p_date and a.state = 'in_flight'
      );
      if cardinality(p_item_keys) = 0 then
        return null;
      end if;
    end if;
    insert into public.scheduled_notification_attempts (
      user_id, notification_type, local_date, notify_hour, timezone,
      last_attempt_hour, state, item_keys, schedule_key
    ) values (
      p_user_id, p_type, p_date, p_notify_hour, p_timezone,
      p_hour, 'in_flight', p_item_keys,
      case when p_type = 'expiry' then 'expiry' else p_notify_hour::text || ':' || p_timezone end
    )
    on conflict do nothing
    returning item_keys into claimed;
    -- If the user explicitly changes the configured send time after a confirmed
    -- failure, preserve the old exact-hour behavior (not a retry). A delivered
    -- or ambiguous in-flight notification still blocks expiry for that day.
    if claimed is null and p_type = 'expiry' then
      update public.scheduled_notification_attempts as a
      set notify_hour = p_notify_hour, timezone = p_timezone,
        last_attempt_hour = p_hour, state = 'in_flight', item_keys = p_item_keys
      where a.user_id = p_user_id and a.notification_type = p_type and a.local_date = p_date
        and a.state = 'failed'
        and (a.notify_hour <> p_notify_hour or a.timezone <> p_timezone)
      returning a.item_keys into claimed;
    end if;
  else
    update public.scheduled_notification_attempts as a
    set state = 'in_flight', last_attempt_hour = p_hour,
      item_keys = array(select unnest(a.item_keys) intersect select unnest(p_item_keys))
    where a.user_id = p_user_id and a.notification_type = p_type and a.local_date = p_date
      and a.notify_hour = p_notify_hour and a.timezone = p_timezone
      and a.state = 'failed' and a.last_attempt_hour < p_hour
      and a.item_keys && p_item_keys
    returning a.item_keys into claimed;
  end if;
  return claimed;
end;
$$;

-- A failure is retryable only after all enabled channels reported no delivery.
-- Ambiguous execution/finish failures leave in_flight (fail closed).
create function public.finish_scheduled_notification_attempt(
  p_user_id uuid, p_type text, p_date date, p_notify_hour integer,
  p_hour integer, p_timezone text, p_delivered boolean, p_item_keys text[]
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  affected integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_user_id::text || ':' || p_type || ':' || p_date::text, 0
  ));

  update public.scheduled_notification_attempts as a
  set state = case
    when not p_delivered and cardinality(p_item_keys) > 0 then 'failed'
    else 'completed'
  end,
  item_keys = case
    when not p_delivered and p_hour < least(23, a.notify_hour + 2)
      then p_item_keys
    else '{}'::text[]
  end
  where a.user_id = p_user_id and a.notification_type = p_type and a.local_date = p_date
    and a.notify_hour = p_notify_hour and a.timezone = p_timezone
    and a.last_attempt_hour = p_hour and a.state = 'in_flight'
    and a.item_keys @> p_item_keys;
  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;

revoke all on function public.claim_scheduled_notification_attempt(uuid,text,date,integer,integer,text,text[]) from public, anon, authenticated, service_role;
revoke all on function public.finish_scheduled_notification_attempt(uuid,text,date,integer,integer,text,boolean,text[]) from public, anon, authenticated, service_role;
grant execute on function public.claim_scheduled_notification_attempt(uuid,text,date,integer,integer,text,text[]) to service_role;
grant execute on function public.finish_scheduled_notification_attempt(uuid,text,date,integer,integer,text,boolean,text[]) to service_role;
