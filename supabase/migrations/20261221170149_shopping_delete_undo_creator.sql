-- #1384: trust a server-captured row, never an undo payload, for creator metadata.
create table private.deleted_shopping_items (
  id uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  row_data jsonb not null,
  deleted_at timestamptz not null default clock_timestamp()
);
create index deleted_shopping_items_deleted_at_idx on private.deleted_shopping_items(deleted_at);
create index deleted_shopping_items_household_id_idx on private.deleted_shopping_items(household_id);
alter table private.deleted_shopping_items enable row level security;
revoke all on private.deleted_shopping_items from public, anon, authenticated;
grant select on private.deleted_shopping_items to authenticated;
create policy deleted_shopping_items_read on private.deleted_shopping_items
  for select to authenticated
  using (
    household_id = (select private.current_household_id())
    and (select private.mfa_access_allowed())
    and deleted_at > statement_timestamp() - interval '1 day'
  );

create function private.capture_deleted_shopping_item()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Purchased-row archival is final and must never create undo snapshots.
  if current_setting('app.archiving_shopping_items', true) = 'true' then
    return old;
  end if;
  -- Cascading household/account deletion must not recreate retained data.
  if not exists (select 1 from public.households where id = old.household_id)
    or not exists (select 1 from auth.users where id = old.user_id) then
    return old;
  end if;
  -- Bound retention without a new scheduled job; stale snapshots cannot be restored.
  delete from private.deleted_shopping_items
  where deleted_at <= statement_timestamp() - interval '1 day';
  insert into private.deleted_shopping_items (id, household_id, row_data)
  values (old.id, old.household_id, to_jsonb(old))
  on conflict (id) do update set
    household_id = excluded.household_id,
    row_data = excluded.row_data,
    deleted_at = clock_timestamp();
  return old;
end;
$$;
revoke all on function private.capture_deleted_shopping_item() from public, anon, authenticated;
create trigger shopping_list_items_capture_deleted after delete on public.shopping_list_items
  for each row execute function private.capture_deleted_shopping_item();

create function private.restore_deleted_shopping_item()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_snapshot private.deleted_shopping_items%rowtype;
begin
  delete from private.deleted_shopping_items where id = new.id returning * into v_snapshot;
  if found then
    if auth.uid() is null
      or v_snapshot.household_id is distinct from private.current_household_id()
      or not private.mfa_access_allowed()
      or v_snapshot.deleted_at <= statement_timestamp() - interval '1 day'
    then
      raise exception 'shopping restore not allowed' using errcode = '42501';
    end if;
    -- Runs AFTER the ordinary assign-household trigger (alphabetical order).
    -- Only this canonical snapshot may restore someone else's creator ID.
    new := jsonb_populate_record(null::public.shopping_list_items, v_snapshot.row_data);
  elsif current_setting('app.restoring_shopping_item_id', true) = new.id::text then
    -- A concurrent restore consumed the selected snapshot; never insert stale NEW.
    raise exception 'shopping restore not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.restore_deleted_shopping_item() from public, anon, authenticated;
create trigger shopping_list_items_restore_deleted before insert on public.shopping_list_items
  for each row execute function private.restore_deleted_shopping_item();

create function public.restore_shopping_item(p_id uuid)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  v_row public.shopping_list_items%rowtype;
  v_previous_restore_id text := current_setting('app.restoring_shopping_item_id', true);
begin
  select restored.* into v_row
  from private.deleted_shopping_items snapshot
  cross join lateral jsonb_populate_record(null::public.shopping_list_items, snapshot.row_data) restored
  where snapshot.id = p_id;
  if not found then
    raise exception 'shopping restore not allowed' using errcode = '42501';
  end if;
  -- Invoker INSERT retains the existing household, reference and MFA RLS checks.
  -- The trigger consumes the snapshot in this transaction; failures roll it back.
  perform set_config('app.restoring_shopping_item_id', p_id::text, true);
  insert into public.shopping_list_items select v_row.*;
  perform set_config('app.restoring_shopping_item_id', coalesce(v_previous_restore_id, ''), true);
end;
$$;
revoke all on function public.restore_shopping_item(uuid) from public, anon;
grant execute on function public.restore_shopping_item(uuid) to authenticated;

-- Preserve the existing authentication/MFA guards when replacing the archive RPC.
create or replace function public.archive_purchased_shopping_items()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_archived_count integer;
  v_household_id uuid := private.current_household_id();
  v_previous_archive_flag text := current_setting('app.archiving_shopping_items', true);
begin
  if not (select private.mfa_access_allowed()) then
    raise exception 'mfa verification required' using errcode = '42501';
  end if;
  if auth.uid() is null or v_household_id is null then
    raise exception 'user does not belong to a household' using errcode = '42501';
  end if;

  perform set_config('app.archiving_shopping_items', 'true', true);
  with moved_rows as (
    delete from public.shopping_list_items
    where household_id = v_household_id
      and status = 'purchased'
    returning user_id, household_id, name, desired_units, note
  )
  insert into public.shopping_list_archive (user_id, household_id, name, desired_units, note, archived_at)
  select user_id, household_id, name, desired_units, note, statement_timestamp()
  from moved_rows;

  get diagnostics v_archived_count = row_count;
  perform set_config('app.archiving_shopping_items', coalesce(v_previous_archive_flag, ''), true);
  return v_archived_count;
end;
$$;
revoke all on function public.archive_purchased_shopping_items() from public, anon;
grant execute on function public.archive_purchased_shopping_items() to authenticated;
