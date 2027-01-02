# Feature Spec: Notifications

## 概要

期限接近 / 期限切れの item をユーザーに通知する。
配信手段は **Web Push** と **Email**、両方ユーザーが選択可能（複数同時可・両方 OFF も可）。

## ユーザーストーリー

- 設定画面で Push / Email / 両方 / なし を選べる
- 通知を出す閾値日数（デフォルト 3）を変更できる
- 通知時刻（デフォルト 08:00）を変更できる
- 通知時刻を解釈するタイムゾーン（デフォルト Asia/Tokyo）を変更できる（#660、旅行・出張・海外赴任時など）
- Push を有効化すると、ブラウザ通知許可がリクエストされる
- iOS Safari など対応外環境ではトーストで案内し、Email を代替で勧める
- 1 日 1 回の配信で、対象 item 件数とサマリが届く

## データ

`notification_preferences` / `push_subscriptions`（`docs/specs/database.md` 参照）

## API

| hook                           | 機能            |
| ------------------------------ | --------------- |
| `useNotificationPreferences()` | 設定取得 / 更新 |
| `usePushSubscription()`        | 購読登録 / 解除 |
| `useTestNotification()`        | テスト通知送信  |

### Edge Functions

| 名前                           | 内容                                                                                                                                                                                                                                                                                | トリガ                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `subscribe-push`               | クライアントから受け取った購読を `push_subscriptions` に upsert（VAPID 鍵管理を Function 内に隠す）。`endpoint` は `user_id` との複合ユニークで、同一端末を別ユーザーが共用し同じ `endpoint` で再購読した場合は旧ユーザーの行を service_role 権限で削除してから upsert する（#826） | クライアント                                                                                                                  |
| `send-expiry-notifications`    | 全ユーザーをループし、`notification_preferences` を見て送信                                                                                                                                                                                                                         | `pg_cron` で `notify_at` 付近に発火（`notification_preferences.timezone` で指定されたユーザーごとのタイムゾーンで解釈、#660） |
| `send-low-stock-notifications` | `low_stock_enabled` が ON のユーザーの日用品を確認し、最低在庫数以下になった新規アイテムをPush/Emailで通知                                                                                                                                                                          | `pg_cron` で毎時発火し、ユーザーごとの `notify_at` と `timezone` に一致した場合                                               |
| `send-test-notification`       | 呼び出しユーザー自身の `push_subscriptions` にのみテスト通知を即時送信（#388）                                                                                                                                                                                                      | クライアント（設定画面の「テスト通知を送信」ボタン）                                                                          |

### 環境変数（Edge Function 側）

- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`
- `RESEND_API_KEY`（Email プロバイダ）
- `RESEND_FROM_ADDRESS`
- `CRON_SECRET`（`send-expiry-notifications` の呼び出し元認証用の共有シークレット）

クライアント側には `VITE_VAPID_PUBLIC_KEY` を埋め込み、購読作成時に使用。

### `send-expiry-notifications` の認証

`send-expiry-notifications` と `send-low-stock-notifications` は `pg_cron` からのみ呼ばれることを想定した非対話的エンドポイントであり、エンドユーザーの JWT を持たない。そのため呼び出し元は `X-Cron-Secret` ヘッダーに Edge Function 側の環境変数 `CRON_SECRET` と同じ値を含める必要があり、一致しない場合は 401 を返す。`pg_cron` からのスケジュール発火は Vault の `cron_secret` を `net.http_post` の `headers` 引数に付与する。

## 配信ロジック

```
SELECT user_id FROM notification_preferences WHERE push_enabled OR email_enabled;

for each user:
  対象 = items WHERE household_id = (U の世帯)
                AND deleted_at IS NULL          -- アーカイブ・削除済みは除く（#1413）
                AND (expiry_date - today) <= preferences.threshold_days
                AND units > 0
                AND opened_remaining IS DISTINCT FROM 0;

  if 対象が空: skip;

  if push_enabled:
    each subscription in push_subscriptions(user_id):
      web-push で payload 送信、410/404 なら subscription 削除

  if email_enabled:
    Resend で 1 通送信（subject: "X 件の食材が期限間近です"）
```

通知本文（push/email の title・body・subject・text）は `user_settings.language`（#620/#630）に応じてja/en
を出し分ける。Edge Functionは`react-i18next`を使えないため、`send-expiry-notifications`/
`send-test-notification` それぞれの `index.ts` 内に `Record<"ja" | "en", ...>` 形式の静的マップを持つ
（`language`未設定時は`ja`にフォールバック）。

## エラー

- `push_enabled` はユーザー単位の設定で、購読は端末ごと。有効なのにこの端末が未登録（ログインし直した、2 台目の端末）なら、設定画面にその旨と「この端末を登録」ボタンを出す（#1461）
- Push 購読失敗（権限拒否 / VAPID 不整合）→ 設定画面でメッセージ
- 失効した購読は配信時に削除
- Push / Email の配信失敗や未設定チャネルは `notification_failures` に固定コードで記録し、設定画面に本人の最近20件を表示する（#1102）。
- 失敗履歴にはプロバイダー応答本文、メールアドレス、Push endpoint、アイテム名を保存しない。Edge Function の `service_role` のみ書き込み、RLS で本人の履歴だけを読める。

## 必要な Web 標準

- `Notification.requestPermission()`
- `navigator.serviceWorker.register('/sw.js')`
- `registration.pushManager.subscribe({ applicationServerKey })`

Service Worker は `vite-plugin-pwa` の `injectManifest` 戦略で書く（PWA 仕様と統合 → `pwa.md`）。

## v1.2 範囲

- 設定画面（preference + 購読）
- Edge Functions 2 本（`subscribe-push`, `send-expiry-notifications`）
- `pg_cron` でスケジュール
- VAPID 鍵生成と環境変数設定の手順を README に追記

## 定期送信（pg_cron + pg_net）#354

- `pg_cron` で **毎時** `send-expiry-notifications?scheduled=true` を呼び出す（`pg_net.http_post`）。
- Edge Function は `scheduled=true` のとき、各ユーザーの `notification_preferences.notify_at` の「時」と、
  そのユーザーの `notification_preferences.timezone`（#660、未設定時は既定の Asia/Tokyo）で解釈した現在時刻の
  「時」が一致する場合に初回送信する。これにより「朝7時」などユーザー指定時刻・タイムゾーンで配信できる。
  実際の配信粒度は時単位のため、設定画面の時刻入力も時単位（分は `00` 固定）に制限している（#708）。
- #1619: 定期送信で有効な全チャネルの配信が失敗したと確認できた場合に限り、同じローカル日付の次の2時間まで、初回に通知対象だったアイテム・通知種別のうち現在も対象のものを再試行する。成功したチャネルが1つでもあれば再試行しない。手動送信・初回の送信対象なし（後続2時間の再試行）・成功済み・日付をまたぐ場合は対象外。配信前の予約は原子的に確保し、成否不明（レスポンスを受け取れない通信例外など）や記録エラーの場合は重複送信を防ぐため再試行しない。通知時刻を利用者が変更した場合は、確実に配信失敗した期限通知だけ新しい指定時刻の初回処理を許可する。
- `notification_logs(user_id, sent_on)` の UNIQUE 制約 + `ignoreDuplicates` upsert で**1 ユーザー 1 日 1 通**に制限。
- 手動呼び出し（クエリなし）は従来どおり全有効ユーザーへ即時送信（デバッグ用途）。
- `X-Cron-Secret` ヘッダーによる呼び出し元認証（#444）を pg_net の呼び出しにも付与する。
- セットアップ:
  - マイグレーション `20260628000002_create_notification_logs.sql` / `20260628000003_schedule_expiry_notifications.sql` / `20260712000001_add_cron_secret_to_expiry_notifications.sql`
  - Vault に `project_url` / `service_role_key` / `cron_secret` を登録（`select vault.create_secret(...)`）。
  - Edge Function 側に `supabase secrets set CRON_SECRET=<cron_secret と同じ値>` を設定。

## 拡張: 開封後使用期限アラートの通知統合（#967）

### 課題

`src/components/atoms/OpenedAlertBadge.tsx` と `src/types/item.ts` の
`resolveOpenedAlertThresholdDays` / `isOpenedAlertDue` は「開封してから推奨使用期限
（既定日数）を過ぎている」状態を判定し、アイテムカード/一覧行にバッジとして表示
している。一方、`send-expiry-notifications` の配信ロジックは `expiry_date` ベースの
期限接近判定のみを対象としており、開封後経過日数（`opened_remaining` がセットされて
からの経過）は通知対象に含まれていない。開封済みの調味料・食品などは `expiry_date`
を持たないことが多く、アプリを開いてバッジを目視するまで気づけない「静かな」
ロス要因になっている。

### スコープ

- やること: 既に実装済みの開封後アラート判定ロジック（`isOpenedAlertDue` 等）を
  `send-expiry-notifications` の日次バッチにも組み込み、Web Push / Email で
  「開封済みの○○が推奨使用期限を過ぎています」という通知を送れるようにする。
  重複抑制は既存の `notification_logs`（1 ユーザー 1 日 1 通の制約、上記「定期送信」
  節）にそのまま乗せ、期限接近通知と開封後アラート通知をまとめて1通に統合する
  （同じユーザーに1日2通送らない）
- やらないこと: 通知本文で期限接近と開封後アラートを別々の配信チャネル・別々の
  時刻に分けることはしない（既存の1日1通ポリシーを維持する）。日用品
  （`item_type = 'daily_goods'`）は `item-type.md` の既存方針（期限概念を持たない）
  に合わせ、開封後アラート通知の対象からも除外する

### データへの影響

なし。既存 `items.opened_at` 等の読み取りのみ（`isOpenedAlertDue` が既に参照している
カラム）。

### エラー

- 開封後アラート対象・期限接近対象のいずれも0件の場合は従来通り送信をスキップする

### 対象範囲（v1）

- `send-expiry-notifications` の対象抽出クエリに `isOpenedAlertDue` 相当の判定を
  追加し、本文テンプレートに開封後アラート分のセクションを追加する
- Edge Function 用に `isOpenedAlertDue` 相当のロジックを `supabase/functions/_shared/`
  へ移植する（既存の `resolveItemType` 等と同じ、クライアント/Edge Function間の
  ロジック複製パターンを踏襲）

### 工数目安

M

## Backlog

- 通知種別の細分化（在庫切れ / 補充提案）
- アプリ内通知センター

## 日用品の低在庫通知（#1055）

- 設定画面の `low_stock_enabled` はユーザー単位の opt-in（既存ユーザーは false）。配信チャネルは既存の `push_enabled` / `email_enabled`、通知時刻とタイムゾーンも同じ設定を使う。
- 対象は実効 `item_type` が `daily_goods` で、`minimum_stock` が設定され、`units <= minimum_stock` のアイテム。判定はダッシュボードの最低在庫アラートと合わせる。最低在庫数は在庫単位（`units`）の値であり、開封中の残量は独立情報として扱う。
- 配信は期限ダイジェストと別の `send-low-stock-notifications` Edge Function とする。1つの日用品アイテムが最低在庫以下に初めてなったとき通知し、在庫が閾値を上回った実行で状態を解除するため、低在庫状態が続く間は同じアイテムを再通知しない。
- `low_stock_notification_states(user_id, item_id)` は Edge Function/service_role のみが書き込み、所有者は自分の行のみ SELECT できる。UNIQUE/PRIMARY KEY による claim で重複する cron 実行の通知を抑止する。
- 毎時の pg_cron が Function を呼び、ユーザーの `notify_at` / `timezone` に一致した実行だけ処理する。Push は失効購読を削除し、Email は `RESEND_API_KEY` 設定時のみ送る。本文は `user_settings.language` の ja/en で作成し、未設定時は ja。
- 設定/状態は `20261003000001_add_low_stock_notifications.sql` で追加。Function は `CRON_SECRET` による `X-Cron-Secret` 検証を行う。

## 配信失敗履歴（#1102）

- `send-expiry-notifications`、`send-waste-digest`、`send-low-stock-notifications` は、opt-in 済みの Push / Email チャネルで配信失敗、送信先未登録、またはサーバー設定不足を検出した場合、`notification_failures` に失敗コードを追記する。成功した他チャネルがあっても失敗したチャネルを記録する。
- 設定画面は認証ユーザー ID を明示して最近20件を取得し、RLS でも本人の行に制限する。ローディング、エラーと再試行、空履歴を表示する。失敗理由は日本語/英語にローカライズする。
- DB は許可リスト値のみ記録し、配信先やプロバイダーのレスポンスを永続化しない。`20261003000002_create_notification_failures.sql` で schema / RLS / 最小権限を追加する。

## 保証期限通知（#1399）

日用品の保証期限まで0〜30日の通知を日次配信に統合する。`notification_preferences.warranty_enabled`（既定true）で受信を切り替える。詳細は [warranty.md](warranty.md) を参照。
