-- #1619: service-only atomic claims, retries and channel outcome isolation.
begin;
select plan(36);

insert into auth.users (id,email) values
 ('11111111-1111-1111-1111-111111111111','retry-fixture@example.test');
set local role service_role;

select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,9,'Asia/Tokyo',array['expiry:a']), null::text[], 'later hour cannot initiate a new notification');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,8,'Asia/Tokyo',array['expiry:a','opened:b']), array['expiry:a','opened:b'], 'exact hour reserves original item categories');
-- The advisory lock is transaction-scoped and key-independent of settings,
-- so an overlapping request for another configured hour waits for commit.
select ok(exists (
  select 1 from pg_catalog.pg_locks
  where locktype = 'advisory' and pid = pg_catalog.pg_backend_pid() and granted
    and classid::bigint = ((pg_catalog.hashtextextended('11111111-1111-1111-1111-111111111111:expiry:2027-01-02',0) >> 32) & 4294967295)
    and objid::bigint = (pg_catalog.hashtextextended('11111111-1111-1111-1111-111111111111:expiry:2027-01-02',0) & 4294967295)
    and objsubid = 1
), 'claim holds the user/type/local-day transaction advisory lock');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,8,'Asia/Tokyo',array['expiry:a']), null::text[], 'overlapping original attempt cannot claim again');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,9,'Asia/Tokyo',array['expiry:a']), null::text[], 'uncertain in-flight delivery cannot retry');
select ok(finish_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,8,'Asia/Tokyo',false,array['expiry:a','opened:b']), 'confirmed full failure recorded');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,9,'UTC',array['expiry:a']), null::text[], 'timezone change cannot retry original attempt');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,9,'Asia/Tokyo',array['expiry:a','expiry:new','expiry:b']), array['expiry:a'], 'retry excludes new items and different alert categories');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,9,'Asia/Tokyo',array['expiry:a']), null::text[], 'overlapping retry cannot claim again');
select ok(finish_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,9,'Asia/Tokyo',false,array['expiry:a']), 'first retry failed');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,9,'Asia/Tokyo',array['expiry:a']), null::text[], 'same-hour retry cannot repeat even after failure');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,10,'Asia/Tokyo',array['expiry:a','opened:b']), array['expiry:a'], 'second retry only contains still-pending categories');
select ok(finish_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,10,'Asia/Tokyo',true,array['expiry:a']), 'success completes attempt');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',8,11,'Asia/Tokyo',array['expiry:a']), null::text[], 'no retry after bound');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-02',11,11,'Asia/Tokyo',array['expiry:a']), null::text[], 'changed configured hour cannot repeat expiry on same date');
select is((select item_keys from scheduled_notification_attempts where notification_type='expiry' and local_date='2027-01-02'), '{}'::text[], 'completed attempt clears item identifiers');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-02',22,22,'Asia/Tokyo',array['low_stock:a']), array['low_stock:a'], 'independent low-stock logical key');
select ok(finish_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-02',22,22,'Asia/Tokyo',false,array['low_stock:a']), 'low-stock confirmed failure');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-02',22,23,'Asia/Tokyo',array['low_stock:a','low_stock:b']), array['low_stock:a'], 'late retry excludes newly low item');
select ok(finish_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-02',22,23,'Asia/Tokyo',true,array['low_stock:a']), 'partial channel success is terminal');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-03',22,0,'Asia/Tokyo',array['low_stock:a']), null::text[], 'no spill to next day');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-03',22,22,'Asia/Tokyo',array['low_stock:b']), array['low_stock:b'], 'next day original schedule works');

-- Explicitly changed expiry hour after confirmed failure retains normal exact-hour behavior.
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-03',8,8,'Asia/Tokyo',array['expiry:a']), array['expiry:a'], 'next day new expiry');
select ok(finish_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-03',8,8,'Asia/Tokyo',false,array['expiry:a']), 'confirmed failure before setting change');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-03',11,11,'Asia/Tokyo',array['expiry:new']), array['expiry:new'], 'explicitly changed exact hour can start after confirmed failure');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-03',12,12,'Asia/Tokyo',array['expiry:new']), null::text[], 'changed hour cannot repeat unknown delivery');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-03',23,23,'Asia/Tokyo',array['low_stock:b','low_stock:c']), array['low_stock:c'], 'changed low-stock hour cannot repeat uncertain original item');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','low_stock','2027-01-04',22,22,'Asia/Tokyo',array['low_stock:b']), array['low_stock:b'], 'unknown item may notify on a new day');
select is(claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-12',8,8,'Asia/Tokyo',array['expiry:a']), array['expiry:a'], 'new active-day expiry claim');
select is((select count(*) from scheduled_notification_attempts where notification_type='expiry' and local_date < '2027-01-05')::int, 0, 'active expiry claim prunes its stale rows');
select is((select count(*) from scheduled_notification_attempts where notification_type='low_stock' and local_date < '2027-01-05')::int, 4, 'prune does not touch other notification types');

reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}',true);
select throws_ok($$select * from scheduled_notification_attempts$$, '42501', 'permission denied for table scheduled_notification_attempts', 'authenticated owner cannot read bookkeeping');
select throws_ok($$select claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-04',8,8,'Asia/Tokyo',array['expiry:a'])$$, '42501', 'permission denied for function claim_scheduled_notification_attempt', 'authenticated cannot claim');
select throws_ok($$select finish_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-04',8,8,'Asia/Tokyo',true,array['expiry:a'])$$, '42501', 'permission denied for function finish_scheduled_notification_attempt', 'authenticated cannot mark outcomes');
reset role;
set local role anon;
select throws_ok($$select * from scheduled_notification_attempts$$, '42501', 'permission denied for table scheduled_notification_attempts', 'anon cannot read bookkeeping');
select throws_ok($$select claim_scheduled_notification_attempt('11111111-1111-1111-1111-111111111111','expiry','2027-01-04',8,8,'Asia/Tokyo',array['expiry:a'])$$, '42501', 'permission denied for function claim_scheduled_notification_attempt', 'anon cannot claim');

reset role;
select * from finish();
rollback;
