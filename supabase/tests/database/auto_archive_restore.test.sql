-- An item the user restored must not be auto-archived again until its expiry date changes.
begin;
select plan(6);

insert into auth.users (id, email) values ('a5a5a5a5-1111-4111-8111-111111111111', 'auto-archive@example.com');
select set_config('request.jwt.claims', '{"sub":"a5a5a5a5-1111-4111-8111-111111111111","role":"authenticated"}', true);
set local role authenticated;

insert into user_settings (user_id, auto_archive_after_days)
values ('a5a5a5a5-1111-4111-8111-111111111111', 7)
on conflict (user_id) do update set auto_archive_after_days = 7;
insert into items (id, user_id, name, units, expiry_date)
values ('a5a5a5a5-0000-4000-8000-000000000001', 'a5a5a5a5-1111-4111-8111-111111111111', 'Old jam', 1, current_date - 30);

select is((select count(*) from public.auto_archive_expired_items())::int, 1, 'archived the first time');

update items set deleted_at = null where name = 'Old jam';
select is((select count(*) from public.auto_archive_expired_items())::int, 0, 'not archived again after a restore');

update items set expiry_date = current_date - 20 where name = 'Old jam';
select is((select count(*) from public.auto_archive_expired_items())::int, 1, 'archived again once the expiry date changed');

select is(
  public.undo_auto_archive(
    array['a5a5a5a5-0000-4000-8000-000000000001']::uuid[],
    (select deleted_at from items where name = 'Old jam')
  ),
  1, 'undone from the toast');
select is((select count(*) from public.auto_archive_expired_items())::int, 0, 'not archived again after an undo');
select is((select deleted_at from items where name = 'Old jam'), null, 'the item stays active');

select * from finish();
rollback;
