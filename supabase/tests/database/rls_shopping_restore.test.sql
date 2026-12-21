-- #1384: server-owned undo snapshots preserve creators across household members.
begin;
select plan(25);

insert into auth.users (id, email) values
  ('13840000-0000-0000-0000-000000000001', 'restore-owner@example.com'),
  ('13840000-0000-0000-0000-000000000002', 'restore-member@example.com'),
  ('13840000-0000-0000-0000-000000000003', 'restore-outsider@example.com');
update public.household_members set household_id = (
  select household_id from public.household_members
  where user_id = '13840000-0000-0000-0000-000000000001'
) where user_id = '13840000-0000-0000-0000-000000000002';
insert into public.items (id, user_id, name) values
  ('13840000-0000-0000-0000-000000000010', '13840000-0000-0000-0000-000000000001', 'Milk inventory');
insert into public.shopping_list_items
  (id, user_id, name, desired_units, note, linked_item_id, auto_added, status, purchased_at, created_item_id, created_at)
values
  ('13840000-0000-0000-0000-000000000011', '13840000-0000-0000-0000-000000000001', 'Milk', 3, 'Keep cold', '13840000-0000-0000-0000-000000000010', true, 'purchased', '2026-12-01', '13840000-0000-0000-0000-000000000010', '2026-11-01'),
  ('13840000-0000-0000-0000-000000000012', '13840000-0000-0000-0000-000000000001', 'Expired undo', 1, null, null, false, 'planned', null, null, now());
create temporary table original_shopping_row as
  select to_jsonb(s) row_data from public.shopping_list_items s
  where id = '13840000-0000-0000-0000-000000000011';
grant select on original_shopping_row to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"13840000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}', true);
delete from public.shopping_list_items where id = '13840000-0000-0000-0000-000000000011';
select is((select count(*)::int from public.shopping_list_items where id = '13840000-0000-0000-0000-000000000011'), 0, 'delete remains physical');
select is((select row_data from private.deleted_shopping_items where id = '13840000-0000-0000-0000-000000000011'), (select row_data from original_shopping_row), 'DELETE captures the canonical row');
select throws_ok($$update private.deleted_shopping_items set row_data = '{}'::jsonb$$, '42501', 'permission denied for table deleted_shopping_items', 'members cannot change saved creators');
select throws_ok($$delete from private.deleted_shopping_items$$, '42501', 'permission denied for table deleted_shopping_items', 'members cannot consume snapshots directly');
select throws_ok($$insert into private.deleted_shopping_items (id, household_id, row_data) values (gen_random_uuid(), gen_random_uuid(), '{}')$$, '42501', 'permission denied for table deleted_shopping_items', 'members cannot forge snapshots');

select set_config('request.jwt.claims', '{"sub":"13840000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is((select count(*)::int from private.deleted_shopping_items), 0, 'outsiders cannot read snapshots');
select throws_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000011')$$, '42501', 'shopping restore not allowed', 'outsiders cannot restore another household row');
select throws_ok($$insert into public.shopping_list_items (id, user_id, name) values ('13840000-0000-0000-0000-000000000011', '13840000-0000-0000-0000-000000000001', 'Forged')$$, '42501', 'shopping restore not allowed', 'direct INSERT cannot steal a deleted row ID');

select set_config('request.jwt.claims', '{"sub":"13840000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}', true);
select lives_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000011')$$, 'another household member can undo');
select is((select to_jsonb(s) from public.shopping_list_items s where id = '13840000-0000-0000-0000-000000000011'), (select row_data from original_shopping_row), 'creator, auto_added, timestamps, links and purchase fields survive unchanged');
select is((select count(*)::int from private.deleted_shopping_items), 0, 'successful restore consumes the snapshot');
select throws_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000011')$$, '42501', 'shopping restore not allowed', 'repeated undo cannot insert duplicates');
select throws_ok($$update public.shopping_list_items set user_id = '13840000-0000-0000-0000-000000000002' where id = '13840000-0000-0000-0000-000000000011'$$, '42501', 'creator cannot be changed', 'restored creator is still immutable');
insert into public.shopping_list_items (id, user_id, name)
values ('13840000-0000-0000-0000-000000000013', '13840000-0000-0000-0000-000000000001', 'Normal insert');
select is((select user_id from public.shopping_list_items where id = '13840000-0000-0000-0000-000000000013'), '13840000-0000-0000-0000-000000000002'::uuid, 'ordinary INSERT still cannot spoof creators');

-- A direct legacy-client undo must also use the canonical snapshot, not its payload.
delete from public.shopping_list_items where id = '13840000-0000-0000-0000-000000000011';
insert into public.shopping_list_items (id, user_id, name, auto_added)
values ('13840000-0000-0000-0000-000000000011', '13840000-0000-0000-0000-000000000003', 'Tampered', false);
select is((select to_jsonb(s) from public.shopping_list_items s where id = '13840000-0000-0000-0000-000000000011'), (select row_data from original_shopping_row), 'legacy INSERT cannot tamper with creator or row content');

-- A stale cross-household reference must still fail normal INSERT RLS, atomically.
delete from public.shopping_list_items where id = '13840000-0000-0000-0000-000000000011';
reset role;
select set_config('request.jwt.claims', '{}', true);
update public.items set household_id = (select household_id from public.household_members where user_id = '13840000-0000-0000-0000-000000000003'), user_id = '13840000-0000-0000-0000-000000000003'
where id = '13840000-0000-0000-0000-000000000010';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"13840000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000011')$$, '42501', 'new row violates row-level security policy for table "shopping_list_items"', 'restore retains reference ownership RLS');
select is((select count(*)::int from private.deleted_shopping_items where id = '13840000-0000-0000-0000-000000000011'), 1, 'failed restore retains its snapshot');

-- MFA and a membership change must use current server state.
reset role;
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
values ('13840000-0000-0000-0000-000000000020', '13840000-0000-0000-0000-000000000002', 'totp', 'verified', now(), now());
set local role authenticated;
select throws_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000011')$$, '42501', 'shopping restore not allowed', 'MFA-enrolled aal1 member cannot undo');
select set_config('request.jwt.claims', '{"sub":"13840000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from private.deleted_shopping_items), 1, 'aal2 member can read the saved row');
reset role;
update public.household_members set household_id = (select household_id from public.household_members where user_id = '13840000-0000-0000-0000-000000000003')
where user_id = '13840000-0000-0000-0000-000000000002';
set local role authenticated;
select throws_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000011')$$, '42501', 'shopping restore not allowed', 'departed member cannot restore the former household row');

reset role;
select set_config('request.jwt.claims', '{"sub":"13840000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;
delete from public.shopping_list_items where id = '13840000-0000-0000-0000-000000000012';
reset role;
update private.deleted_shopping_items set deleted_at = now() - interval '2 days' where id = '13840000-0000-0000-0000-000000000012';
set local role authenticated;
select throws_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000012')$$, '42501', 'shopping restore not allowed', 'expired snapshots cannot be restored');
select throws_ok($$select public.restore_shopping_item('13840000-0000-0000-0000-000000000099')$$, '42501', 'shopping restore not allowed', 'unknown IDs cannot create new rows');
reset role;
select ok(not has_function_privilege('anon', 'public.restore_shopping_item(uuid)', 'execute'), 'anonymous callers cannot invoke restore');
select ok(not has_function_privilege('authenticated', 'private.restore_deleted_shopping_item()', 'execute'), 'clients cannot invoke the privileged trigger directly');
select lives_ok($$delete from public.households where id = (select household_id from public.household_members where user_id = '13840000-0000-0000-0000-000000000001')$$, 'household cascade deletion still works');

select * from finish();
rollback;
