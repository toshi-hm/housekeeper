-- 週次食品ロスダイジェストを利用者のタイムゾーンで「月曜の朝」に届ける(#1378)
--
-- 20260905000003 の cron '0 * * * 1' は UTC の月曜にしか動かない。JST(UTC+9)の
-- 月曜 0〜8 時は UTC の日曜にあたるため、既定設定(JST・8 時)の利用者には火曜の
-- 朝に届いていた。
--
-- UTC の日曜〜火曜に毎時実行すると、UTC-12〜UTC+14 のどの地域の「月曜の各時」も
-- 含められる。曜日と時刻は Edge Function 側(isWasteDigestDue)で利用者の
-- タイムゾーンに合わせて判定し、同じ週の二重送信は
-- waste_streaks.last_evaluated_week で防ぐ。

select cron.unschedule('send-waste-digest-monday')
where exists (select 1 from cron.job where jobname = 'send-waste-digest-monday');

select cron.unschedule('send-waste-digest-weekly')
where exists (select 1 from cron.job where jobname = 'send-waste-digest-weekly');

select cron.schedule(
  'send-waste-digest-weekly',
  '0 * * * 0-2',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/send-waste-digest?scheduled=true',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'),
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
