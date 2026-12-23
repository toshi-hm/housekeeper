-- Explicit backup IDs must win over metadata fallback, regardless of array order.
begin;
select no_plan();
insert into auth.users (id,email) values
 ('14541454-1111-4111-8111-111111111111','identity-a@example.com'),
 ('14541454-2222-4222-8222-222222222222','identity-b@example.com');
insert into items (id,user_id,name,barcode,content_amount,content_unit) values
 ('14541454-aaaa-4aaa-8aaa-aaaaaaaaaaaa','14541454-1111-4111-8111-111111111111','Identity','identity-backup',1,'piece'),
 ('14541454-dddd-4ddd-8ddd-dddddddddddd','14541454-1111-4111-8111-111111111111','Other item','identity-other',1,'piece'),
 ('14541454-eeee-4eee-8eee-eeeeeeeeeeee','14541454-2222-4222-8222-222222222222','Foreign item','identity-foreign',1,'piece');
insert into item_lots (id,user_id,item_id,units,unit_price,purchase_date,expiry_date) values
 ('14541454-bbbb-4bbb-8bbb-bbbbbbbbbbbb','14541454-1111-4111-8111-111111111111','14541454-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2,100,'2026-12-15','2026-12-20'),
 ('14541454-cccc-4ccc-8ccc-cccccccccccc','14541454-1111-4111-8111-111111111111','14541454-aaaa-4aaa-8aaa-aaaaaaaaaaaa',3,100,'2026-12-15','2026-12-20'),
 ('14541454-dddd-4ddd-8ddd-dddddddddddd','14541454-1111-4111-8111-111111111111','14541454-dddd-4ddd-8ddd-dddddddddddd',4,100,'2026-12-15','2026-12-20'),
 ('14541454-eeee-4eee-8eee-eeeeeeeeeeee','14541454-2222-4222-8222-222222222222','14541454-eeee-4eee-8eee-eeeeeeeeeeee',5,100,'2026-12-15','2026-12-20');

select set_config('request.jwt.claims','{"sub":"14541454-1111-4111-8111-111111111111","role":"authenticated"}',true);
set local role authenticated;
select public.set_lot_freezing(id,'frozen',updated_at,30,2) from item_lots
 where item_id='14541454-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select public.set_lot_freezing(id,'thawed',updated_at,30,2) from item_lots
 where id='14541454-cccc-4ccc-8ccc-cccccccccccc';
create temp table identity_lots as select * from item_lots where item_id='14541454-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
create temp table identity_events as select * from lot_freezing_events;
create temp table identity_backup as select jsonb_build_array(
 jsonb_build_object('id','14541454-ffff-4fff-8fff-ffffffffffff','units',1,'purchased_units',1,
   'unit_price',100,'purchase_date','2026-12-15','expiry_date','2026-12-20',
   'frozen_at',null,'thawed_at',null,'freeze_days',null,'thaw_days',null),
 (select to_jsonb(l) || jsonb_build_object('id',upper(l.id::text)) from identity_lots l where units=2),
 (select to_jsonb(l) from identity_lots l where units=3)) as lots;

create function pg_temp.restore_identity(p_order int[], p_keep_c boolean, p_new_id uuid default '14541454-ffff-4fff-8fff-ffffffffffff')
returns void language plpgsql as $$
declare v_lots jsonb;
begin
 delete from item_lots where item_id='14541454-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 insert into item_lots (id,user_id,item_id,units,unit_price,purchase_date,expiry_date,frozen_at,thawed_at,freeze_days,thaw_days)
 select id,user_id,item_id,units,unit_price,purchase_date,expiry_date,frozen_at,thawed_at,freeze_days,thaw_days
 from identity_lots where units=2 or p_keep_c;
 select jsonb_agg(case when n=0 then b.lots->n || jsonb_build_object('id',p_new_id) else b.lots->n end order by position)
 into v_lots from identity_backup b, unnest(p_order) with ordinality as o(n,position);
 perform * from public.import_items_batch(jsonb_build_array(jsonb_build_object(
   'name','Identity','barcode','identity-backup','content_amount',1,'content_unit','piece','lots',v_lots)), 'overwrite');
 if exists (
   select 1 from identity_lots expected left join item_lots actual using(id)
   where (expected.units=2 or p_keep_c) and
     (actual.id is null or (actual.units,actual.purchased_units,actual.frozen_at,actual.thawed_at,actual.expiry_date,actual.effective_expiry_date)
       is distinct from (expected.units,expected.purchased_units,expected.frozen_at,expected.thawed_at,expected.expiry_date,expected.effective_expiry_date))
 ) then raise exception 'Explicit IDs lost their lot state'; end if;
 if (select count(*) from item_lots where item_id='14541454-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and units=1
     and id <> p_new_id and id not in(select id from identity_lots) and frozen_at is null) <> 1 then
   raise exception 'New restored lot stole an explicit or foreign ID';
 end if;
 if (select jsonb_agg(to_jsonb(e) order by id) from lot_freezing_events e)
   is distinct from (select jsonb_agg(to_jsonb(e) order by id) from identity_events e) then
   raise exception 'Per-lot audit history changed';
 end if;
end;
$$;

select lives_ok(format('select pg_temp.restore_identity(%L::int[],%L::boolean)',test.lot_order,test.keep_c),
 'explicit IDs and distinct histories survive order ' || test.lot_order)
from (values ('{0,1}',false),('{1,0}',false),
 ('{0,1,2}',true),('{0,2,1}',true),('{1,0,2}',true),('{1,2,0}',true),('{2,0,1}',true),('{2,1,0}',true)) test(lot_order,keep_c);
select lives_ok($q$ select pg_temp.restore_identity('{0,1,2}',true,'14541454-dddd-4ddd-8ddd-dddddddddddd') $q$,
 'an ID owned by another item cannot steal a reserved lot');
select is((select units from item_lots where id='14541454-dddd-4ddd-8ddd-dddddddddddd'),4,'other item stays unchanged');
select lives_ok($q$ select pg_temp.restore_identity('{0,1,2}',true,'14541454-eeee-4eee-8eee-eeeeeeeeeeee') $q$,
 'an ID owned by another household cannot steal a reserved lot');
reset role;
select is((select units from item_lots where id='14541454-eeee-4eee-8eee-eeeeeeeeeeee'),5,'foreign household stays unchanged');
select * from finish();
rollback;
