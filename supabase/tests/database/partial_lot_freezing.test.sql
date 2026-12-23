-- #1447: freezing or thawing some units splits the lot without losing or doubling data.
begin;
select plan(38);

insert into auth.users (id, email) values
  ('14471447-1111-1111-1111-111111111111', 'partial-a@example.com'),
  ('14471447-2222-2222-2222-222222222222', 'partial-b@example.com');
insert into items (id, user_id, name, content_amount) values
  ('14471447-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '14471447-1111-1111-1111-111111111111', 'Bread', 6);
-- now() is constant here, so an old updated_at makes the first change visible.
insert into item_lots (id, user_id, item_id, units, purchased_units, unit_price, purchase_date, expiry_date, store_name, created_at, updated_at)
  values ('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '14471447-1111-1111-1111-111111111111',
    '14471447-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 6, 6, 120, '2030-01-01', '2030-01-05', 'Shop', '2030-01-01', '2030-01-01');
-- One of six consumed, one of the remaining five opened.
update item_lots set units = 5, opened_remaining = 2 where id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
create temp table snap as select id, updated_at, opened_at from item_lots where id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
alter table item_lots disable trigger item_lots_set_updated_at;
update item_lots set updated_at = '2030-01-02' where id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
alter table item_lots enable trigger item_lots_set_updated_at;
grant select on snap to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"14471447-2222-2222-2222-222222222222","role":"authenticated"}', true);
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'frozen', '2030-01-02', 14, 2, 2) $q$, '42501', 'Lot unavailable', 'other household cannot split');

select set_config('request.jwt.claims', '{"sub":"14471447-1111-1111-1111-111111111111","role":"authenticated"}', true);
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'frozen', '2030-01-02', 14, 2, 0) $q$, '22023', 'Invalid unit count', 'zero units rejected');
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'frozen', '2030-01-02', 14, 2, 5) $q$, '22023', 'Invalid unit count', 'all units is not a split');
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'frozen', '2030-01-02', 14, 2, null) $q$, '22023', 'Invalid unit count', 'null units rejected');
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'frozen', '2030-01-02', 0, 2, 2) $q$, '22023', 'Invalid freezing input', 'invalid duration rejected');
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'thawed', '2030-01-02', 14, 2, 2) $q$, '40001', 'Invalid freezing transition', 'unfrozen units cannot be thawed');
select is((select count(*)::int from item_lots), 1, 'rejected operations leave no split');

create temp table frozen_part as select * from public.set_partial_lot_freezing(
  '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'frozen', '2030-01-02', 14, 2, 3);
select is((select units from frozen_part), 3, 'selected units move to a new lot');
select ok((select frozen_at is not null and thawed_at is null from frozen_part), 'the new lot is frozen');
select ok((select opened_remaining is null and opened_at is null from frozen_part), 'the new lot holds sealed units only');
select is((select origin_lot_id from frozen_part), '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid, 'the new lot records its purchase');
select ok((select (p.unit_price, p.purchase_date, p.expiry_date, p.store_name, p.user_id, p.household_id)
    is not distinct from (l.unit_price, l.purchase_date, l.expiry_date, l.store_name, l.user_id, l.household_id)
  from frozen_part p, item_lots l where l.id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'purchase details are inherited');
select ok((select l.units = 2 and l.opened_remaining = 2 and l.opened_at is not distinct from s.opened_at and l.frozen_at is null
    and l.effective_expiry_date = '2030-01-05'
  from item_lots l join snap s using (id)), 'the original keeps the opened unit, state and expiry');
select ok((select p.created_at > l.created_at from frozen_part p, item_lots l where l.id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'the split lot sorts after its original');
select is((select sum(units)::int from item_lots), 5, 'stock is unchanged');
select is((select sum(purchased_units)::int from item_lots), 6, 'purchased quantity is unchanged');
select is((select sum(unit_price * purchased_units)::int from item_lots), 720, 'spending is unchanged');
select is((select purchased_units from frozen_part), 3, 'consumed units stay with the original purchase quantity');
select is((select frozen_lot_count from items where id = '14471447-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), 1, 'one frozen lot is aggregated');
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'frozen', '2030-01-02', 14, 2, 1) $q$, '40001', 'Lot changed', 'a replay cannot split twice');
select is((select count(*)::int from item_lots), 2, 'the replay adds no lot');

create temp table thawed_part as select t.* from frozen_part p,
  lateral public.set_partial_lot_freezing(p.id, 'thawed', (select updated_at from item_lots where id = p.id), 14, 1, 1) t;
select ok((select units = 1 and frozen_at is not null and thawed_at is not null from thawed_part), 'some frozen units can be thawed');
select ok((select t.frozen_at = l.frozen_at and l.thawed_at is null and l.units = 2
  from thawed_part t, item_lots l where l.id = (select id from frozen_part)), 'the rest stays frozen with the same date');
select is((select origin_lot_id from thawed_part), '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid, 'a second split keeps the first purchase');
select is((select array_agg(action order by occurred_at) from lot_freezing_events where lot_id = (select id from thawed_part)), array['frozen', 'thawed'], 'the split lot inherits its freezing history');
select is((select count(*)::int from lot_freezing_events where lot_id = (select id from frozen_part)), 1, 'the remaining frozen lot keeps its own history');
select is((select sum(units)::int from item_lots), 5, 'stock is unchanged after thawing');
select is((select sum(purchased_units)::int from item_lots), 6, 'purchased quantity is unchanged after thawing');

select lives_ok($q$ select public.set_lot_freezing(id, 'frozen', updated_at, 14, 2) from item_lots where id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, 'the remaining lot can be frozen as a whole');
select is((select count(distinct coalesce(origin_lot_id, lot_id))::int from lot_freezing_events where action = 'frozen'), 1, 'one purchase is rescued once');

update item_lots set purchased_units = 99 where id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
insert into item_lots (id, user_id, item_id, units, purchased_units) values ('14471447-cccc-cccc-cccc-cccccccccccc',
  '14471447-1111-1111-1111-111111111111', '14471447-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 4, 99);
select is((select purchased_units from item_lots where id = '14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 3, 'clients still cannot rewrite purchased units after a split');
select is((select purchased_units from item_lots where id = '14471447-cccc-cccc-cccc-cccccccccccc'), 4, 'new lots still record their own purchased units');
select throws_ok($q$ select private.copy_lot_freezing_events('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '14471447-cccc-cccc-cccc-cccccccccccc') $q$, '42501', 'Lot unavailable', 'history cannot be copied to an unrelated lot');
select throws_ok($q$ select private.copy_lot_freezing_events('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', (select id from frozen_part)) $q$, '42501', 'Lot unavailable', 'history cannot be copied twice');

reset role;
select ok(not has_function_privilege('anon', 'public.set_partial_lot_freezing(uuid, text, timestamptz, integer, integer, integer)', 'execute'), 'anon cannot split');
select ok(not has_function_privilege('anon', 'private.copy_lot_freezing_events(uuid, uuid)', 'execute'), 'anon cannot copy history');

insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values
  ('14471447-3333-3333-3333-333333333333', '14471447-1111-1111-1111-111111111111', 'totp', 'verified', now(), now());
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"14471447-1111-1111-1111-111111111111","role":"authenticated","aal":"aal1"}', true);
select throws_ok($q$ select public.set_partial_lot_freezing('14471447-cccc-cccc-cccc-cccccccccccc', 'frozen', now(), 14, 2, 1) $q$, '42501', 'Lot unavailable', 'aal1 cannot split once MFA is enabled');
select throws_ok($q$ select private.copy_lot_freezing_events('14471447-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '14471447-cccc-cccc-cccc-cccccccccccc') $q$, '42501', 'Lot unavailable', 'aal1 cannot reach the definer helper');

select * from finish();
rollback;
