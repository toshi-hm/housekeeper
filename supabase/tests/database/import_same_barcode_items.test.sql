-- #1464: 同じバーコードのアイテムが複数あっても、復元で入れ替わらず、欠落もしない。
begin;
select no_plan();
insert into auth.users (id,email) values
 ('14641464-1111-4111-8111-111111111111','same-barcode@example.com'),
 ('14641464-2222-4222-8222-222222222222','same-barcode-empty@example.com');
insert into items (id,user_id,name,barcode,content_amount,content_unit,created_at) values
 ('14641464-aaaa-4aaa-8aaa-aaaaaaaaaaaa','14641464-1111-4111-8111-111111111111','Milk 1L','same-barcode',1000,'mL','2026-12-01'),
 ('14641464-bbbb-4bbb-8bbb-bbbbbbbbbbbb','14641464-1111-4111-8111-111111111111','Milk 500mL','same-barcode',500,'mL','2026-12-02');
insert into item_lots (id,user_id,item_id,units) values
 ('14641464-a001-4aaa-8aaa-aaaaaaaaaaaa','14641464-1111-4111-8111-111111111111','14641464-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2),
 ('14641464-b001-4bbb-8bbb-bbbbbbbbbbbb','14641464-1111-4111-8111-111111111111','14641464-bbbb-4bbb-8bbb-bbbbbbbbbbbb',7);

create function pg_temp.backup_item(p_name text, p_units int, p_lot_id uuid) returns jsonb language sql as $$
 select jsonb_build_object('name',p_name,'barcode','same-barcode','content_amount',1,'content_unit','piece',
   'lots',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id',p_lot_id,'units',p_units,'purchased_units',p_units))));
$$;
create function pg_temp.stock() returns text language sql as $$
 select string_agg(i.name || '=' || l.units || '@' || left(i.id::text,13), ',' order by i.name, l.units, i.id)
 from items i join item_lots l on l.item_id=i.id where i.barcode='same-barcode';
$$;

select set_config('request.jwt.claims','{"sub":"14641464-1111-4111-8111-111111111111","role":"authenticated"}',true);
set local role authenticated;

-- ロット ID で照合する（名前を変えた後でも、ファイル内の順序が逆でも同じ行に戻す）
select results_eq($q$ select action from public.import_items_batch(jsonb_build_array(
   pg_temp.backup_item('Half',7,'14641464-b001-4bbb-8bbb-bbbbbbbbbbbb'),
   pg_temp.backup_item('Full',2,'14641464-a001-4aaa-8aaa-aaaaaaaaaaaa')),'overwrite') $q$,
 array['updated','updated'],'both items are updated');
select is(pg_temp.stock(),'Full=2@14641464-aaaa,Half=7@14641464-bbbb','lot IDs keep the two items apart');

-- ロット ID のない古いバックアップは名前で照合する
select lives_ok($q$ select * from public.import_items_batch(jsonb_build_array(
   pg_temp.backup_item('Half',8,null), pg_temp.backup_item('Full',3,null)),'overwrite') $q$,'legacy backup restores');
select is(pg_temp.stock(),'Full=3@14641464-aaaa,Half=8@14641464-bbbb','names keep the two items apart');

-- スキップは、対応する行がそれぞれ残っていれば何もしない
select results_eq($q$ select action from public.import_items_batch(jsonb_build_array(
   pg_temp.backup_item('Half',1,null), pg_temp.backup_item('Full',1,null)),'skip') $q$,
 array['skipped','skipped'],'repeating a skip import adds nothing');

-- 片方だけ残っている場合、残っている行をもう一方のアイテムで上書きしない
delete from items where id='14641464-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select results_eq($q$ select action from public.import_items_batch(jsonb_build_array(
   pg_temp.backup_item('Full',3,null), pg_temp.backup_item('Half',8,null)),'overwrite') $q$,
 array['created','updated'],'the missing item is created and the remaining one is updated');
select is((select l.units from item_lots l where l.item_id='14641464-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),8,'the remaining item keeps its own stock');

-- 1 件だけのバックアップは、名前が変わっていても従来どおりバーコードで照合する
delete from items where barcode='same-barcode' and name='Full';
select results_eq($q$ select action from public.import_items_batch(jsonb_build_array(
   pg_temp.backup_item('Renamed',4,null)),'overwrite') $q$,array['updated'],'a single item still matches by barcode');
reset role;

-- 空の世帯へのスキップ復元で、2 件目が欠落しない
select set_config('request.jwt.claims','{"sub":"14641464-2222-4222-8222-222222222222","role":"authenticated"}',true);
set local role authenticated;
select results_eq($q$ select action from public.import_items_batch(jsonb_build_array(
   pg_temp.backup_item('Half',7,'14641464-b001-4bbb-8bbb-bbbbbbbbbbbb'),
   pg_temp.backup_item('Full',2,'14641464-a001-4aaa-8aaa-aaaaaaaaaaaa')),'skip') $q$,
 array['created','created'],'both items are restored into an empty household');
select results_eq($q$ select action from public.import_items_batch(jsonb_build_array(
   pg_temp.backup_item('Half',7,'14641464-b001-4bbb-8bbb-bbbbbbbbbbbb'),
   pg_temp.backup_item('Full',2,'14641464-a001-4aaa-8aaa-aaaaaaaaaaaa')),'skip') $q$,
 array['skipped','skipped'],'running the same import again does not duplicate them');
select is((select count(*)::int from items where barcode='same-barcode'),2,'exactly two items exist');
reset role;
select * from finish();
rollback;
