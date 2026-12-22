begin;
select plan(8);
insert into auth.users(id, email) values
  ('a3990000-0000-0000-0000-000000000001', 'warranty-owner@example.com'),
  ('a3990000-0000-0000-0000-000000000002', 'warranty-member@example.com'),
  ('a3990000-0000-0000-0000-000000000003', 'warranty-outsider@example.com');
update public.household_members set household_id =
  (select household_id from public.household_members where user_id = 'a3990000-0000-0000-0000-000000000001')
where user_id = 'a3990000-0000-0000-0000-000000000002';
insert into public.items(id, user_id, name, item_type, warranty_until) values
  ('a3990000-0000-0000-0000-000000000011', 'a3990000-0000-0000-0000-000000000001', 'Vacuum', 'daily_goods', '2027-01-20');
update public.items set receipt_path = household_id::text || '/' || id::text || '/receipt/a3990000-0000-0000-0000-000000000099.png' where id = 'a3990000-0000-0000-0000-000000000011';
insert into storage.buckets (id, name, public)
values ('item-images', 'item-images', false)
on conflict (id) do nothing;
insert into storage.objects(bucket_id, name) select 'item-images', receipt_path from public.items where id = 'a3990000-0000-0000-0000-000000000011';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a3990000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select warranty_until::text from public.items where id = 'a3990000-0000-0000-0000-000000000011'), '2027-01-20', 'household member reads warranty');
select is((select count(*)::int from storage.objects where name like '%/receipt/%'), 1, 'household member reads receipt photo');
with changed as (update public.items set warranty_until = '2027-02-01' where id = 'a3990000-0000-0000-0000-000000000011' returning 1)
select is((select count(*)::int from changed), 1, 'household member edits warranty');
select throws_ok($$update public.items set receipt_path = 'a3990000-0000-0000-0000-000000000003/a3990000-0000-0000-0000-000000000011/receipt/a3990000-0000-0000-0000-000000000099.png' where id = 'a3990000-0000-0000-0000-000000000011'$$, '23514', null, 'rejects cross-household path');
select throws_ok($$update public.items set warranty_path = household_id::text || '/' || id::text || '/receipt/a3990000-0000-0000-0000-000000000099.png' where id = 'a3990000-0000-0000-0000-000000000011'$$, '23514', null, 'rejects wrong photo purpose');

select set_config('request.jwt.claims', '{"sub":"a3990000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is((select count(*)::int from public.items where id = 'a3990000-0000-0000-0000-000000000011'), 0, 'outsider cannot read warranty');
select is((select count(*)::int from storage.objects where name like '%/receipt/%'), 0, 'outsider cannot read receipt');
with changed as (update public.items set warranty_until = null where id = 'a3990000-0000-0000-0000-000000000011' returning 1)
select is((select count(*)::int from changed), 0, 'outsider cannot edit warranty');
select * from finish();
rollback;
