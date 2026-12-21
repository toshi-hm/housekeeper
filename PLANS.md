# PLANS.md — housekeeper

このドキュメントは housekeeper の **要件整理〜MVP 確定までの設計記録** と、**Phase 別の TODO / 進捗管理** を統合したものです。
GitHub Issues は本ファイルから派生させて運用します（→ §10 / `.claude/commands/issue-sync.md`）。

> **更新ルール**
>
> - Step 1〜8 の決定事項は **追記型**（覆る場合は取り消し線 + 新決定）。
> - Phase 別 TODO は **チェックボックス + Issue 番号** を併記。完了は `[x]`、起票済みは `<!-- issue:#NN -->` を行末に付ける。
> - 重要な判断変更は §決定ログに必ず追記する。

---

## Step 1. 要件整理

### 1.1. 機能要件（Functional）

#### F-01. 認証

- メールアドレス + パスワードによるサインアップ / サインイン / サインアウト（Supabase Auth）
- セッション維持（`onAuthStateChange` で自動同期）
- 単一ユーザー前提だが、データはすべて `user_id` スコープで RLS

#### F-02. 在庫アイテム CRUD

- 名前・バーコード・カテゴリ・保管場所・数量・購入日・消費期限・メモ・画像 を保持
- **数量モデル（重要）**:
  - `units`: 購入時の点数（整数, 例: 3本）
  - `content_amount`: 1点あたりの内包量（数値, 例: 500.00）
  - `content_unit`: 単位（`mL` / `g` / `個` / `枚` / `本` / `袋` / etc.）
  - `opened_remaining`: 開封中 1 点の残量（`content_unit` 単位）
  - 表示はトグルで「総量」⇔「点数 × 内包量」を切替

#### F-03. バーコードスキャン → 商品検索

- カメラから読み取り（`@zxing/browser`）
- バーコード文字列を Supabase Edge Function `barcode-lookup` に投げ、Open Food Facts などから商品名/カテゴリ/画像を取得
- 取得結果でフォームを自動入力

#### F-04. 期限切れアラート

- 状態 4 種: `expired` / `expiring-soon` / `ok` / `unknown`
- 閾値: デフォルト **3 日**（ユーザーが設定で変更可能）
- 一覧バナー / カードバッジで視覚強調

#### F-05. マスタ管理（カテゴリ・保管場所）

- ユーザーごとに自由に追加 / 編集 / 削除
- 削除時に紐づく item は `null` に戻す（FK は `ON DELETE SET NULL`）

#### F-06. 在庫消費（数量デクリメント）

- 「使った」アクションで `opened_remaining` を減らす
- `opened_remaining = 0` で `units--`、`opened_remaining` は `content_amount` にリセット
- 操作ごとに `consumption_logs` に記録（item_id, delta, occurred_at）
- `units = 0` になっても **削除はせず "使い切り" 状態**にする（履歴のため）

#### F-07. 買い物リスト

- 自由入力アイテム + 既存 item からの「補充」追加
- ステータス: `planned` / `purchased`
- 「購入完了」で自動的に `items` 行を作成（quantity / 単位 / 期限を入力）

#### F-08. 画像アップロード

- Supabase Storage `item-images` バケット
- パス: `<user_id>/<item_id>.<ext>`
- private バケット + RLS、表示は signed URL（短期キャッシュ）

#### F-09. 通知（期限接近）

- ユーザーが選択可能（複数同時可）:
  - **Web Push**（Service Worker + VAPID, 主）
  - **Email**（Edge Function + Resend など、副）
  - なし
- 閾値（何日前か）と通知時刻もユーザー設定
- 配信は Edge Function を Supabase Cron (`pg_cron`) で 1 日 1 回起動

#### F-10. PWA / オフライン（参照のみ）

- `vite-plugin-pwa` でインストール可能化
- 在庫一覧 / 詳細 / バッジは **stale-while-revalidate** でオフライン参照可
- 編集系（add/update/delete/consume）はオフライン時に **エラー表示**で抑止（キューイングしない）

#### F-11. 統計ダッシュボード

- カテゴリ別在庫件数
- 期限ステータス分布（expired / expiring-soon / ok / unknown）
- 月別消費量（`consumption_logs` ベース）
- ライブラリ: Recharts（軽量）

#### F-12. i18n（日本語 / 英語）

- `react-i18next` + 名前空間別 JSON
- 言語切替は設定画面 + ブラウザ言語フォールバック（`ja` がデフォルト）
- 日付フォーマット / 数値フォーマットも localize

### 1.2. 非機能要件（Non-Functional）

| 区分             | 要件                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------- |
| パフォーマンス   | 一覧 200 件で初回描画 < 1.5s（モバイル 4G）、画像は遅延ロード                          |
| セキュリティ     | Supabase RLS による完全分離、Storage は signed URL のみ、Push は VAPID                 |
| 可用性           | 静的ホスティング（Cloudflare Pages）。Edge Function は Supabase 標準 SLA               |
| アクセシビリティ | キーボード操作、ラベル付与、コントラスト AA                                            |
| テスト           | `bun test`（happy-dom）でユーティリティ・hooks をユニットカバレッジ目標 70%、VRT で UI |
| 開発体験         | TypeScript strict、`bun lint` / `bun fmt` / `Stylelint`必須通過                        |
| モバイル         | 主要動線はワンハンド操作（ボタンは画面下〜中央寄せ、44px+）                            |

### 1.3. 決定事項

- 単一ユーザー前提を維持（共有は将来 Backlog）
- ダークモード / CSV エクスポートは Backlog
- 通知は **Push と Email のユーザー選択制**
- オフラインは **参照のみ**（編集オフラインキューは作らない）
- テストランナーは `bun test`（Vitest 不採用）
- 数量は `units × content_amount` モデル、開封中残量を別カラムで保持

---

## Step 2. ユースケース設計

### 2.1. 主要アクター

- **オーナー（単一ユーザー）**: 全機能を利用。サインイン済み。
- **未認証ユーザー**: `/login` 以外アクセス不可。

### 2.2. 主要ユースケース一覧

| ID    | ユースケース                  | トリガ                         | 主フロー                                                     | 完了状態                                    |
| ----- | ----------------------------- | ------------------------------ | ------------------------------------------------------------ | ------------------------------------------- |
| UC-01 | サインアップ                  | `/login` のサインアップタブ    | email + password 入力 → アカウント作成 → ダッシュボード      | 認証済みでホーム到達                        |
| UC-02 | サインイン                    | `/login`                       | email + password → 認証成功                                  | ダッシュボード表示                          |
| UC-03 | バーコードで在庫追加          | ホームの「Add」→ Scan ボタン   | カメラ起動 → 読取 → 商品情報取得 → 数量/期限/場所入力 → 保存 | items に行追加・一覧反映                    |
| UC-04 | 手動で在庫追加                | ホームの「Add」→ 手入力        | フォーム入力 → 保存                                          | 同上                                        |
| UC-05 | 在庫を編集                    | item 詳細「Edit」              | フォーム → 保存                                              | 値更新                                      |
| UC-06 | 在庫を消費（使う）            | item 詳細「Use」               | 量を入力 → opened_remaining 減算 / units 自動デクリメント    | 残量更新・消費ログ追加                      |
| UC-07 | 在庫を削除                    | item 詳細「Delete」            | 確認ダイアログ → 削除                                        | items 行削除                                |
| UC-08 | 期限近いものを把握            | ホーム閲覧                     | バナー & カードのバッジで把握                                | ユーザー認知                                |
| UC-09 | 検索・絞り込み                | 検索ボックス / フィルタ        | 名前/バーコード/カテゴリ/保管場所/期限ステータス で絞る      | 結果一覧                                    |
| UC-10 | 買い物リストに追加            | 既存 item「補充」 or 自由入力  | 名称・希望数量入力                                           | shopping_list_items に追加                  |
| UC-11 | 買い物リストから購入完了      | shopping list の item「購入」  | 数量/単位/期限を入力 → items 化                              | inventory に反映、shopping_list は archived |
| UC-12 | カテゴリ / 保管場所マスタ管理 | 設定画面                       | 追加・改名・削除                                             | マスタ更新、参照 item は SET NULL           |
| UC-13 | 通知設定                      | 設定画面                       | Push / Email / 閾値日数 / 通知時刻 を選択                    | preference 保存・購読                       |
| UC-14 | 通知受信                      | バックエンドのスケジュール配信 | 期限接近/超過の item を通知                                  | OS 通知 or 受信メール                       |
| UC-15 | 統計を見る                    | ダッシュボード「Stats」タブ    | グラフ表示                                                   | カテゴリ/期限/消費量を可視化                |
| UC-16 | 言語切替                      | 設定画面                       | ja/en 選択                                                   | 全 UI が即時切替                            |
| UC-17 | オフライン参照                | 機内で起動                     | キャッシュから一覧表示                                       | 編集系は disabled / トースト警告            |

### 2.3. 決定事項

- 主要動線は「**追加 / 確認 / 消費**」の 3 つ。これを最短 2 タップに収める設計を Step 3 で行う。
- 削除はソフトデリートしない（履歴は consumption_logs / purchases で表現）。
- 「使い切り」状態（units=0 & opened_remaining=0）は表示上は淡色化、フィルタで除外可能。

---

## Step 3. 画面設計・UI 設計

### 3.1. ルーティング（TanStack Router）

```
src/routes/
  __root.tsx
  login.tsx                              # 未認証
  _auth.tsx                              # 認証ガード
  _auth.index.tsx                        # ダッシュボード（一覧）
  _auth.items.new.tsx                    # 在庫追加
  _auth.items.$itemId.tsx                # 在庫詳細
  _auth.items.$itemId.edit.tsx           # 在庫編集
  _auth.items.$itemId.consume.tsx        # 消費フォーム（モーダル/ページ）  ※新規
  _auth.shopping.tsx                     # 買い物リスト                       ※新規
  _auth.stats.tsx                        # 統計                                ※新規
  _auth.settings.tsx                     # 設定（マスタ/通知/言語/閾値）       ※新規
  _auth.settings.categories.tsx          # カテゴリ管理                        ※新規
  _auth.settings.locations.tsx           # 保管場所管理                        ※新規
  _auth.settings.archived-items.tsx      # アーカイブ済みアイテム一覧/復元      ※新規 (#419)
```

### 3.2. 主要画面とコンポーネント

| 画面              | template / page           | 主な organisms                                                    | 主な molecules / atoms                        |
| ----------------- | ------------------------- | ----------------------------------------------------------------- | --------------------------------------------- |
| ログイン          | `LoginPage`               | `AuthForm`                                                        | FormField, Button, Input                      |
| ダッシュボード    | `DashboardPage`           | `ItemList`, `ExpiryBanner`, `Header`                              | `ItemCard`, `SearchBar`, `FilterChips`        |
| 在庫追加          | `ItemNewPage`             | `ItemForm`, `BarcodeScanner`                                      | FormField, ImageUploader, QuantityInput       |
| 在庫詳細          | `ItemDetailPage`          | `ItemDetailView`, `ConsumeButton`                                 | `ExpiryBadge`, `QuantityDisplay`, `ItemImage` |
| 在庫編集          | `ItemEditPage`            | `ItemForm`                                                        | 同上                                          |
| 消費              | `ItemConsumePage` (modal) | `ConsumeForm`                                                     | `QuantityInput`, `UnitToggle`                 |
| 買い物リスト      | `ShoppingPage`            | `ShoppingList`, `ShoppingForm`                                    | `ShoppingRow`                                 |
| 統計              | `StatsPage`               | `CategoryStatsChart`, `ExpiryStatsChart`, `ConsumptionTrendChart` | —                                             |
| 設定              | `SettingsPage`            | `NotificationSettings`, `LanguageToggle`, `MasterDataLinks`       | Toggle, Select                                |
| カテゴリ/保管場所 | `MasterDataPage`          | `MasterDataList`, `MasterDataForm`                                | Input, Button                                 |

### 3.3. 主要 atoms / molecules（追加分）

- atoms: `QuantityDisplay`, `UnitToggle`, `EmptyState`, `Spinner`, `Toast`, `ImageThumbnail`, `LanguageBadge`
- molecules: `QuantityInput`（units / amount / unit を 1 つの編集 UI に）、`ImageUploader`（drop + Storage 連携）、`FilterChips`（期限/カテゴリ/場所）、`ConfirmDialog`、`ShoppingRow`

### 3.4. モバイル UX 規約

- 下部固定の「+ Add」ボタン（ダッシュボード）
- 一覧はカード 2 列（sm 以上で 3 列）
- 主要アクションは親指リーチ範囲（画面下 3 分の 1）に配置
- スキャナはフルスクリーンモーダル

### 3.5. 決定事項

- 統計は **タブ切替ではなく独立ルート** `/stats`（深掘り時の URL 共有のため）
- 設定はサブルートで構造化（`/settings/categories`, `/settings/locations`）
- 消費 (`/consume`) はモーダルではなく **ルート扱い**（戻るで詳細に戻る、リロードに耐える）

---

## Step 4. データ設計

### 4.1. テーブル一覧（Postgres / Supabase）

```sql
-- すべて RLS 有効、ポリシー: auth.uid() = user_id

categories                -- カテゴリマスタ
storage_locations         -- 保管場所マスタ
items                     -- 在庫
consumption_logs          -- 消費イベント
shopping_list_items       -- 買い物リスト
notification_preferences  -- 通知設定（1 user 1 行）
push_subscriptions        -- Web Push 購読（複数デバイス可）
user_settings             -- 言語/期限閾値/通知時刻 など（1 user 1 行）
```

詳細は `docs/specs/database.md` に集約。各列・FK・index は同ファイルが SOT（Single Source of Truth）。

### 4.2. items の数量モデル詳細

```
units: int                      -- 残点数（購入時に確定、消費で減る）
content_amount: numeric(12,2)   -- 1 点あたりの内包量
content_unit: text              -- 'mL' | 'g' | 'kg' | 'L' | '個' | '枚' | '本' | '袋' | etc.
opened_remaining: numeric(12,2) -- 開封中 1 点の残量。null は未開封
```

**消費アルゴリズム**:

1. `delta` を `opened_remaining` から減算
2. `opened_remaining < 0` になったら、不足分を次の点から消費
   - `units -= ceil(不足 / content_amount)`
   - `opened_remaining = content_amount - (不足 % content_amount)` （0 なら content_amount）
3. `units < 0` は不可（バリデーション）
4. 全工程を `consumption_logs` に 1 行追加（before/after を持たせる）

### 4.3. consumption_logs

```sql
id uuid pk,
user_id uuid,
item_id uuid references items(id) on delete cascade,
delta_amount numeric(12,2) not null,
delta_unit text not null,
units_before int not null,
units_after int not null,
opened_remaining_before numeric(12,2),
opened_remaining_after numeric(12,2),
occurred_at timestamptz default now()
```

### 4.4. shopping_list_items

```sql
id uuid pk,
user_id uuid,
name text not null,
desired_units int not null default 1,
linked_item_id uuid null references items(id) on delete set null, -- 補充元
note text,
status text not null check (status in ('planned','purchased')) default 'planned',
purchased_at timestamptz,
created_item_id uuid null references items(id) on delete set null  -- 購入完了で生成された item
```

### 4.5. notification_preferences / push_subscriptions / user_settings

- `notification_preferences`: `push_enabled bool`, `email_enabled bool`, `threshold_days int default 3`, `notify_at time default '08:00'`
- `push_subscriptions`: `endpoint text`, `p256dh text`, `auth text`, `user_agent text`, `created_at`
- `user_settings`: `language text default 'ja'`, `default_unit text default 'mL'`, `expiry_warning_days int default 3`

### 4.6. Storage バケット

- `item-images`（private）。RLS: `bucket_id = 'item-images' AND (storage.foldername(name))[1] = auth.uid()::text`
- 取得は `createSignedUrl(60 * 60)` で 1 時間署名 URL

### 4.7. 決定事項

- マスタテーブルは **user スコープ**（共通マスタは持たない）
- 削除戦略: マスタは `SET NULL`、items 削除は `consumption_logs` を `CASCADE`（履歴は item 単位で意味を持つため）
- `expiry_warning_days` は `user_settings` に保持（既存 `EXPIRY_WARNING_DAYS = 3` 定数は廃止予定）

---

## Step 5. API 設計・処理設計

### 5.1. 大方針

- **クライアントから直接 Supabase へ**（PostgREST / Auth / Storage / Functions）
- バックエンド独自サーバなし
- CORS 突破 / 秘匿が必要な処理のみ Edge Function

### 5.2. Edge Functions

| 名前                        | 役割                                             | トリガ                                       | 状況                  |
| --------------------------- | ------------------------------------------------ | -------------------------------------------- | --------------------- |
| `barcode-lookup`            | Open Food Facts などへ問い合わせて商品情報を返す | クライアントから `supabase.functions.invoke` | 既存                  |
| `send-expiry-notifications` | 期限接近 item を集計し Push / Email を配信       | `pg_cron` で daily                           | 新規                  |
| `subscribe-push`            | VAPID で Web Push 購読を登録                     | クライアント                                 | 新規（or RPC でも可） |

### 5.3. クライアント処理層

- `src/hooks/` に Query / Mutation を集約
- 直接 `supabase.from(...)` はコンポーネントから呼ばない（hook 経由）
- バリデーションは Zod スキーマ（`src/types/`）で **入力前 / レスポンス後** 両方

### 5.4. 主要 API（hook 単位）

| hook                                                                    | 操作               | キャッシュキー                                     |
| ----------------------------------------------------------------------- | ------------------ | -------------------------------------------------- |
| `useItems`                                                              | 一覧 (filter 付き) | `['items', filters]`                               |
| `useItem(id)`                                                           | 単体               | `['items', id]`                                    |
| `useCreateItem` / `useUpdateItem` / `useDeleteItem`                     | CUD                | invalidate `['items']`                             |
| `useConsumeItem(id)`                                                    | 消費               | invalidate `['items', id]`, `['consumption-logs']` |
| `useConsumptionLogs(itemId?)`                                           | 消費履歴           | `['consumption-logs', itemId]`                     |
| `useCategories` / `useStorageLocations`                                 | マスタ             | `['categories']` / `['locations']`                 |
| `useShoppingList` / `useUpsertShoppingItem` / `usePurchaseShoppingItem` | 買い物             | `['shopping']`                                     |
| `useBarcodeLookup`                                                      | 商品検索           | キャッシュなし                                     |
| `useUploadItemImage`                                                    | 画像アップロード   | invalidate item                                    |
| `useNotificationPreferences` / `usePushSubscription`                    | 通知               | `['preferences']`                                  |
| `useUserSettings`                                                       | 設定               | `['settings']`                                     |

### 5.5. 決定事項

- 1 hook = 1 関心。CRUD はコロケーション。
- 楽観更新は **数量消費** と **チェックボックス系** にのみ適用（add/edit は通常）。
- Edge Function 経由は最小限。RLS で済むものは直接呼ぶ。

---

## Step 6. 状態管理・データ取得設計

### 6.1. レイヤー分け

| レイヤー             | ライブラリ / 仕組み                      | 用途                                        |
| -------------------- | ---------------------------------------- | ------------------------------------------- |
| サーバ状態           | TanStack Query v5                        | items / logs / shopping / settings 等すべて |
| URL 状態             | TanStack Router の searchParams / params | 検索クエリ・フィルタ・ページング            |
| グローバル UI 状態   | React Context（最小）                    | Toast、Auth セッション、i18n                |
| ローカル UI 状態     | `useState` / `useReducer`                | フォーム入力、モーダル開閉                  |
| 永続クライアント状態 | `localStorage` 経由のラッパー            | 言語選択、最後に選んだフィルタ、単位トグル  |

### 6.2. 認証セッション

- `src/lib/auth.tsx` に `AuthProvider`（既存 `_auth.tsx` で利用）
- セッションは Supabase が cookie 管理。ガードは `_auth.tsx` で `redirect`

### 6.3. キャッシュ戦略

- `staleTime`: 一覧 30s、設定/マスタ 5min、消費ログ 0
- `refetchOnWindowFocus`: true
- PWA オフライン時は **persisted query**（`@tanstack/query-sync-storage-persister` + IndexedDB）で last-known を表示

### 6.4. 決定事項

- グローバル状態は最小化（Auth, Toast, i18n のみ）。
- 「フィルタ条件」は URL に置く（共有 / 戻る対応）。
- 「単位トグル」は item 単位の表示状態 → URL ではなく localStorage。

---

## Step 7. エラー・例外設計

### 7.1. エラー分類

| 分類               | 発生源                         | UX                                                             |
| ------------------ | ------------------------------ | -------------------------------------------------------------- |
| 入力検証           | Zod resolver                   | フィールド下にメッセージ                                       |
| 認証エラー         | Supabase Auth                  | サインイン画面でメッセージ、保護ルートは redirect              |
| 認可エラー (RLS)   | PostgREST                      | トースト「Permission denied」+ 一覧を再取得                    |
| ネットワーク       | fetch / Realtime               | トースト「オフラインのようです」+ Query は retry               |
| Storage 制限       | Storage API                    | フォーム下にエラー、アップロードボタン disabled                |
| Edge Function 失敗 | barcode-lookup / notifications | フォールバック（手入力可）+ 状況をログ                         |
| 競合               | items 同時更新                 | last-write-wins、ただし items の `updated_at` で楽観ロック検出 |
| オフライン編集     | PWA キャッシュからの mutation  | mutation 自体を block + トースト                               |

### 7.2. 例外境界

- ルートレベル `ErrorBoundary` で予期しない例外をキャッチ → サニタイズしたメッセージ + Reload ボタン
- 各 Page は **Loading / Empty / Error / Content** の 4 状態を必ず実装（UI 規約）

### 7.3. ログ / 観測

- クライアントの `console.error` に加え、`VITE_SENTRY_DSN` を設定した場合のみ Sentry へエラー送信（opt-in、既定は無効）
  <!-- issue:#67 --> 詳細: `docs/specs/architecture.md` Observability セクション

### 7.4. 決定事項

- すべての mutation は失敗時にトーストを出す（無音失敗の禁止）
- ItemForm は **入力中の値を localStorage に下書き保存**（ネットワーク失敗時の救済）

---

## Step 8. MVP（v1）の確定とロードマップ

### 8.1. MVP（v1）— 着地基準

> 既存実装をベースに、**抜けている重要要素**を埋めて単一ユーザーが日常運用できる状態にする。

| 区分       | スコープ                                                                 |
| ---------- | ------------------------------------------------------------------------ |
| Auth       | 既存の email/password ログイン + サインアップ + サインアウト             |
| Items      | CRUD + **画像アップロード（Storage）** + **新数量モデル** + **消費操作** |
| マスタ     | カテゴリ / 保管場所のテーブル化 + 管理画面                               |
| 期限       | 既存バッジ + 閾値をユーザー設定に逃がす                                  |
| バーコード | 既存スキャナの **読取精度改善 + フォールバック手入力**                   |
| 一覧       | フィルタ（カテゴリ/場所/期限ステータス）+ ソート（期限/購入日/作成日）   |
| i18n       | ja/en の最低限カバー（全画面）                                           |
| 設定       | 言語 / 期限閾値 / デフォルト単位                                         |
| テスト     | `bun test` 導入 + utils/hook の主要ケース + VRT 既存維持                 |
| エラー     | Toast 整備、削除確認、4 状態（Loading/Empty/Error/Content）を一覧化      |

### 8.2. v1.1（買い物 / 履歴）

- 買い物リスト（自由入力 / 補充 / 購入完了）
- 消費ログ閲覧 UI（item 詳細にタブ）

### 8.3. v1.2（通知 / PWA）

- PWA 化（インストール可・参照オフライン）
- Push / Email の選択制通知
- 通知時刻と閾値の設定

### 8.4. v1.3（統計）

- カテゴリ別在庫数
- 期限ステータス分布
- 月次消費量グラフ

### 8.5. Backlog（v2 以降 / 未確定）

- ダークモード
- CSV / JSON エクスポート
- Sentry / 観測基盤
- 定期購入予測
- 在庫推移グラフ

以下は spec ドラフト済み・実装方針が決まったため Backlog から昇格した（タスク breakdown は §10）:

- 購入先（店舗）記録と店舗別価格比較（v1.6, #697） — 詳細: `docs/specs/features/consumption-purchase.md`
  「購入先（店舗）記録と店舗別価格比較」節
- レシート一括登録（v1.7, #696） — 詳細: `docs/specs/features/receipt-scan.md`
- 在庫優先の週間献立プランナー（v1.8, #715） — 詳細: `docs/specs/features/meal-plan.md`。
  `recipes`/`recipe_items`・`recipe-suggest`・買い物リスト・期限アラートを統合する新規
  `meal_plans` テーブル + `/_auth/meal-plan` ルート。実装は spec ドラフトのみで、本 spec
  ドラフト PR には含めない
- 多人数共有 + Alexa マルチユーザー対応（v2, #64 / #159） — 詳細: `docs/specs/features/household-sharing.md`。
  「Single user」制約の変更を伴う根本方針変更のため、実装は複数 PR に分割する（§9 決定ログ参照）
- 買い物中モード拡張（v1.11, #981 / #982 / #983） — 詳細: `docs/specs/features/shopping-mode.md`
- バーコード即時消費（v1.12, #924） — 詳細: `docs/specs/features/quick-consume.md`
- 食品ロス削減ダッシュボード＆週次ダイジェスト通知（v1.13, #925） — 詳細:
  `docs/specs/features/waste-reduction-dashboard.md`
- 棚卸し写真チェック（シェルフスキャン）（v1.14, #927） — 詳細: `docs/specs/features/shelf-scan.md`
- レシートレビューでの店舗別価格上昇アラート（v1.15, #941） — 詳細:
  `docs/specs/features/receipt-scan.md`「9. 拡張」節
- 開封後使用期限アラートの通知統合（v1.16, #967） — 詳細: `docs/specs/features/notifications.md`
  「拡張: 開封後使用期限アラートの通知統合」節
- 類似アイテム名のマージ提案（v1.17, #990） — 詳細: `docs/specs/features/similar-item-suggestion.md`
- 月次予算超過アラート（v1.18, #991） — 詳細: `docs/specs/features/budget-alert.md`
- bun test カバレッジ回帰ゲート導入（v1.19, #992） — CI設定のみのため spec ドラフトなし

### 8.6. MVP の完了判定

- 既存 + 上記 v1 機能がすべて動く
- `bun run build` / `bun run lint` / `bun test` / `bun run build-storybook` がすべて緑
- 主要動線（追加 / 編集 / 消費 / 削除 / 検索）の VRT が登録済み

---

## §9. 決定ログ

| 日付       | 決定                                                                                                                                                                                                                                                                                                                           | 理由                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-04-30 | MVP 再定義（既存実装の抜けを取り込む）                                                                                                                                                                                                                                                                                         | Q1=b                                                                                                                                 |
| 2026-04-30 | 通知は Push + Email のユーザー選択制                                                                                                                                                                                                                                                                                           | Q4=c                                                                                                                                 |
| 2026-04-30 | オフラインは参照のみ                                                                                                                                                                                                                                                                                                           | Q5=a                                                                                                                                 |
| 2026-04-30 | テストランナーは `bun test` を採用、Vitest 不採用                                                                                                                                                                                                                                                                              | Q6=b                                                                                                                                 |
| 2026-04-30 | 数量は `units × content_amount` + `opened_remaining` モデル                                                                                                                                                                                                                                                                    | Q7 補足                                                                                                                              |
| 2026-04-30 | Issue 同期は Skill (`.claude/skills/project/issue-sync`) で運用                                                                                                                                                                                                                                                                | Q8=b                                                                                                                                 |
| 2026-07-31 | 「Single user」制約を変更し、世帯（household）単位の多人数共有を実装する方針を承認（#64 / #159）。設計は `docs/specs/features/household-sharing.md`                                                                                                                                                                            | ユーザー承認（issue #64/#159 対応の feature-proposal フロー）                                                                        |
| 2026-07-31 | レシート一括登録（#696）・購入先/店舗別価格比較（#697）を spec ドラフト済みとして Backlog から昇格                                                                                                                                                                                                                             | ユーザー承認（feature-proposal フロー）                                                                                              |
| 2026-08-01 | 在庫優先の週間献立プランナー（#715）を spec ドラフト済みとして Backlog から昇格                                                                                                                                                                                                                                                | ユーザー承認（feature-proposal フロー）                                                                                              |
| 2026-08-11 | 間取りマップ（v1.9）を追加。2D編集と3D参照を段階導入し、既存写真マップは互換維持                                                                                                                                                                                                                                               | ユーザー承認。2DはReact+SVG、3Dはthree+R3F、保存は意味モデルJSONB                                                                    |
| 2026-08-23 | アイテム種別（食料品 / 日用品）を追加（v1.10）。種別は `categories.kind`（既定）+ `items.item_type`（個別上書き）の2層で保持する                                                                                                                                                                                               | ユーザー要望。カテゴリ1件の切り替えで既存在庫をまとめて分類でき、例外は個別に上書きできるため（`days_use_after_opening` と同構造）   |
| 2026-09-05 | Claude Routines 自動起票の新機能提案12件のうち10件（#924/#925/#927/#941/#967/#981/#982/#983/#990/#991）を spec ドラフト済みとして Backlog から昇格（v1.11〜v1.18）。#992（bun test カバレッジ回帰ゲート）はCI設定のみのため spec なしで v1.19 に直接追加。#942（写真からのAI商品名・カテゴリ推定登録）はユーザー判断でスキップ | ユーザー承認（feature-proposal フロー、issue 単位で個別確認）                                                                        |
| 2026-12-20 | [#1409](https://github.com/toshi-hm/housekeeper/pull/1409) で lint / format を `bun lint` / `bun fmt` に移行。CSS lint は Stylelint、import/export 順序は Bun から読み込む `eslint-plugin-simple-import-sort` を維持                                                                                                           | Bun 1.5.0 で `bun lint` と `bun fmt` が正式に入り、ツールを Bun に寄せた。CSS は Bun lint の対象外で、並べ替えは既存ルールを保つため |

---

## §10. Phase 別 TODO（Issue 同期対象）

> **記法**:
>
> - 起票済み: `<!-- issue:#42 -->` を行末に追加
> - 完了: `[x]` に変更（Issue は close）
> - 1 行 = 1 Issue を原則
> - Skill `issue-sync`（`.claude/skills/project/issue-sync/SKILL.md`）で未起票分を自動起票・チェック済みを close

### v1 — MVP（既存実装の polish + 必須追加）

#### 1) 基盤 / 共通

- [x] `bun test` 環境構築（happy-dom + bun:test の preload 設定） <!-- issue:#8 -->
- [x] ESLint / oxlint / oxfmt をフックで CI 化（`bun run check` を追加。現在は [#1409](https://github.com/toshi-hm/housekeeper/pull/1409) で Bun lint / fmt に移行済み。CSS lint は Stylelint を維持） <!-- issue:#9 -->
- [x] エラーハンドリング標準化（Toast 共通、ErrorBoundary、4 状態） <!-- issue:#10 -->
- [x] 削除アクションに `ConfirmDialog` を導入 <!-- issue:#11 -->
- [x] i18n 基盤導入（react-i18next + ja/en, 名前空間: `common`/`items`/`auth`/`settings`/`shopping`/`stats`） <!-- issue:#12 -->
- [x] `user_settings` テーブル新設 + 言語 / 期限閾値 / デフォルト単位 / 通知時刻 <!-- issue:#13 -->

#### 2) データモデル / DB

- [x] migration 追加: `categories` <!-- issue:#14 -->
- [x] migration 追加: `storage_locations` <!-- issue:#15 -->
- [x] migration 追加: items 拡張（`units`, `content_amount`, `content_unit`, `opened_remaining`, `category_id`, `storage_location_id`） <!-- issue:#16 -->
- [x] migration 追加: `consumption_logs` <!-- issue:#17 -->
- [x] migration 追加: `user_settings` <!-- issue:#18 -->
- [x] migration 追加: `item-images` Storage バケット + RLS <!-- issue:#19 -->
- [x] 既存 `items.quantity` のデータマイグレーション戦略（→ `units` に移行、`content_amount=1`、`content_unit='個'` を初期値） <!-- issue:#20 -->

#### 3) 在庫機能

- [x] `useItems` を新スキーマに対応（filter / sort / pagination） <!-- issue:#21 -->
- [x] `ItemForm` 改修（QuantityInput / UnitToggle / ImageUploader） <!-- issue:#22 -->
- [x] `ItemConsumePage` 新規（消費フォーム + アルゴリズム実装） <!-- issue:#23 -->
- [x] `useConsumeItem` hook 追加（楽観更新） <!-- issue:#24 -->
- [x] 一覧フィルタ UI（カテゴリ / 場所 / 期限ステータス） <!-- issue:#25 -->
- [x] 一覧ソート UI（期限近い順 / 購入日 / 作成日） <!-- issue:#26 -->
- [x] 「使い切り」の淡色化 + 既定で隠す <!-- issue:#27 -->

#### 4) マスタ管理

- [x] `useCategories` / `useStorageLocations` hook <!-- issue:#28 -->
- [x] `MasterDataPage`（カテゴリ） <!-- issue:#29 -->
- [x] `MasterDataPage`（保管場所） <!-- issue:#30 -->
- [x] ItemForm の category / location を Select に変更 <!-- issue:#31 -->

#### 5) 画像

- [x] `useUploadItemImage` hook（Supabase Storage） <!-- issue:#32 -->
- [x] `ImageUploader` molecule（drop / preview / 差し替え） <!-- issue:#33 -->
- [x] `ItemImage` atom（signed URL の自動更新） <!-- issue:#34 -->

#### 6) バーコード

- [x] `BarcodeScanner` の読取失敗時のリトライ UI <!-- issue:#35 -->
- [x] スキャン後の手入力フォールバック導線 <!-- issue:#36 -->
- [x] `barcode-lookup` の戻り値拡張（カテゴリのマッピング案を入れる） <!-- issue:#37 -->

#### 7) 期限切れ

- [x] `EXPIRY_WARNING_DAYS` 定数を `user_settings.expiry_warning_days` に置換 <!-- issue:#38 -->
- [x] `ExpiryBadge` のテストを `bun test` で追加 <!-- issue:#39 -->

#### 8) i18n / 設定

- [x] `LanguageToggle` atom <!-- issue:#40 -->
- [x] `SettingsPage`（言語 / 閾値 / デフォルト単位） <!-- issue:#41 -->
- [x] 全画面の文言外出し（ja.json / en.json） <!-- issue:#42 -->

#### 9) テスト / VRT

- [x] `getExpiryStatus` の境界値テスト <!-- issue:#43 -->
- [x] 消費アルゴリズムのテスト（`opened_remaining` 跨ぎ、units=0、丸め誤差） <!-- issue:#44 -->
- [x] 主要 hook の happy path テスト <!-- issue:#45 -->
- [x] 新 organisms の Storybook + VRT 登録 <!-- issue:#46 -->

### v1.1 — 買い物リスト / 履歴

- [x] migration: `shopping_list_items` <!-- issue:#47 -->
- [x] `useShoppingList` / `useUpsertShoppingItem` / `usePurchaseShoppingItem` <!-- issue:#48 -->
- [x] `ShoppingPage` + `ShoppingList` organism <!-- issue:#49 -->
- [x] item 詳細に「補充」ボタン → `shopping_list_items` 追加 <!-- issue:#50 -->
- [x] 購入完了モーダル → `items` 行作成 <!-- issue:#51 -->
- [x] item 詳細に「履歴」タブ（consumption_logs） <!-- issue:#52 -->

### v1.2 — PWA / 通知

- [x] `vite-plugin-pwa` 導入（manifest / icons / install prompt） <!-- issue:#53 -->
- [x] `@tanstack/query-sync-storage-persister` + IndexedDB <!-- issue:#54 -->
- [x] サービスワーカー: stale-while-revalidate（一覧 / 詳細 / 画像） <!-- issue:#55 -->
- [x] migration: `notification_preferences`, `push_subscriptions` <!-- issue:#56 -->
- [x] Edge Function `send-expiry-notifications` <!-- issue:#57 -->
- [x] Edge Function `subscribe-push`（VAPID 鍵管理） <!-- issue:#58 -->
- [x] `NotificationSettings` organism（Push / Email / 閾値 / 時刻） <!-- issue:#59 -->
- [x] Resend など Email プロバイダ選定 + 環境変数 <!-- issue:#60 -->

### v1.3 — 統計

- [x] Recharts 導入 <!-- issue:#61 -->
- [x] `useStats` hook（集計クエリ群） <!-- issue:#62 -->
- [x] `StatsPage` + 3 グラフ organism <!-- issue:#63 -->

### v1.4 — 期限カレンダー

- [x] spec: `docs/specs/features/expiry-calendar.md` 作成 <!-- issue:#82 -->
- [x] DB migration: `items.deleted_at timestamptz null` 追加（ソフトデリート） <!-- issue:#83 -->
- [x] `useItems` を `deleted_at IS NULL` フィルタ対応 + `itemSchema` 更新 <!-- issue:#84 -->
- [x] `useSoftDeleteItem` hook 追加（チェックボックスで論理削除） <!-- issue:#85 -->
- [x] `useCreateItem` にバーコード一致ソフトデリート品の復活ロジック追加 <!-- issue:#86 -->
- [x] カテゴリ管理にカラーピッカー追加（`categories.color` 活用） <!-- issue:#87 -->
- [x] フッター 5 メニュー化（Calendar 追加、Add Item を `justify-around` で常に中央） <!-- issue:#88 -->
- [x] `_auth.calendar.tsx` ルート + 上部サマリーセクション（期限切れ赤/今週黄/今月その他） <!-- issue:#89 -->
- [x] チェックボックス → 斜線 UI + `useSoftDeleteItem` 呼び出し <!-- issue:#90 -->
- [x] `ExpiryCalendar` organism（月ビュー、カテゴリ別色分けイベント） <!-- issue:#91 -->

### v1.5 — 在庫 AI チャット（Gemini 無料枠）

> ページトップの AI ボタンからチャットで在庫を質問できるようにする。設計: `docs/specs/features/inventory-chat.md`（親 Issue: #423）

- [x] 設計ドキュメント + PLANS.md 更新 <!-- issue:#424 -->
- [x] Edge Function `inventory-chat` 新設（Gemini `gemini-2.5-flash` / RLS スコープ） <!-- issue:#425 -->
- [x] `useInventoryChat` hook + 型 / Zod <!-- issue:#426 -->
- [x] チャット UI（`ChatBubble` / `ChatComposer` / `InventoryChatPanel` + Story） <!-- issue:#427 -->
- [x] レイアウト統合（AI ボタン）+ i18n `chat` 名前空間 <!-- issue:#428 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#429 -->
- [x] 献立考案エージェント: Edge Function `meal-plan-chat` + パネルの「在庫確認 / 献立」切替
      （設計: `inventory-chat.md` §9）

### v1.6 — 購入先（店舗）記録と店舗別価格比較

> 設計: `docs/specs/features/consumption-purchase.md`「購入先（店舗）記録と店舗別価格比較」節（親 Issue: #697）

- [x] migration: `item_lots.store_name text null` 追加
- [x] `createLot` / `updateLot` に `store_name` を追加
- [x] 購入（ロット編集）フォームに店舗名入力 + サジェスト（`useStoreNameSuggestions`）
- [x] 購入履歴画面（CSVエクスポート）に店舗名列を追加
- [x] `useStorePriceComparisons`（統計ページ集計）+ 統計ページの店舗別価格比較カード
      （`StorePriceComparisonCard`、2店舗以上のデータがあるアイテムのみ表示）
- [x] JSON バックアップ（v2, #693）の `ItemLotExport` に `store_name` を追加（後方互換）。
      `import_items_batch` RPC も対応
- [x] テスト / CI 整備と PR CI グリーン化

### v1.7 — レシート一括登録（Gemini Vision）

> 設計: `docs/specs/features/receipt-scan.md`（親 Issue: #696）

- [x] Edge Function `receipt-scan` 新設（Gemini Vision / RLS スコープ / レート制限）
- [x] `useReceiptScan` hook + 型 / Zod
- [x] レビュー UI（`ReceiptLineItemRow` / `ReceiptReviewPanel` + Story）
- [x] `ReceiptScanPage` ルート追加 + ダッシュボードからのエントリーポイント
- [x] i18n `receiptScan` 名前空間
- [x] テスト / CI 整備と PR CI グリーン化

### v1.8 — 在庫優先の週間献立プランナー（Weekly Meal Planner）

> 設計: `docs/specs/features/meal-plan.md`（親 Issue: #715）。`recipes`/`recipe_items`・
> `checkRecipeStock`/`useExecuteRecipe`・買い物リスト・期限アラートを統合する。

- [x] migration: `meal_plans` テーブル新設（`unique(user_id, planned_date)` + RLS）
- [x] `useMealPlans` / `useUpsertMealPlan` hook
- [x] `useExecuteMealPlan` hook（既存 `useExecuteRecipe` のラッパー + `executed_at` 更新）
- [x] 在庫確認・買い物リスト追加導線（`checkRecipeStock` / `useUpsertShoppingItem` 再利用）
- [x] `MealSlot` / `MealSlotRecipePicker` / `MealPlanStockWarning` molecule + Story
- [x] `WeeklyMealPlanner` organism + Story
- [x] 空き枠レコメンド（内部 `rankRecipesByExpiringStock` + 外部 `recipe-suggest` フォールバック、
      `MealPlanExpiryRecommendation` molecule + Story）
- [x] `/_auth/meal-plan` ルート + ダッシュボードからのショートカット
- [x] i18n `mealPlan` 名前空間
- [x] テスト / CI 整備と PR CI グリーン化

### v1.9 — 間取りマップ（2D編集 + 3D参照）

> 詳細: `docs/specs/features/floor-plan-map.md`、実装計画: `docs/floor-plan-map-plan.md`

- [ ] 設計: 技術選定・状態遷移・テストマトリクス・運用方針を確定
- [ ] migration: `floor_plans` と `floor_plan_item_placements`、RLS、index、updated_at trigger
- [ ] `FloorPlanDocument` Zod schema、編集reducer、グリッド吸着、Undo/Redo
- [ ] `useFloorPlan` / `useUpsertFloorPlan` / `useFloorPlanItemPlacements`
- [ ] フッター左から3番目のマップタブ、`/_auth/map`、検索と詳細遷移
- [ ] `FloorPlanViewer`（SVG）と写真マップの表示モード統合
- [ ] `FloorPlanEditor`（線・矩形・ラベル・家具、キーボード操作）
- [ ] 在庫検索・間取り上の配置・配置解除
- [ ] `ThreeDFloorPlanViewer`（route-level lazy load、2Dフォールバック）
- [ ] Storybook / axe / Chromatic / bun:test / Playwright / pgTAP
- [ ] モックデータ・ローカル確認・性能計測・Sentry固定分類

### v1.10 — アイテム種別（食料品 / 日用品）

> 詳細: `docs/specs/features/item-type.md`

- [x] 設計: 種別の持ち方（カテゴリ既定 + アイテム個別上書き）とUI方針を確定
- [x] migration: `categories.kind`（not null default 'food'）と `items.item_type`（nullable）
- [x] `ITEM_TYPES` / `resolveItemType` と `itemFormSchema` / hook の対応
- [x] `ItemTypeSelect`（atom）・`ItemTypeTabs`（molecule）+ Story + 単体テスト
- [x] `ItemForm`: 種別セグメント、日用品では期限欄を出さない・送信時に期限を空にする
- [x] ダッシュボード: 「すべて / 食料品 / 日用品」タブ（URL search param `type`）
- [x] カテゴリ管理画面: 既定の種別の設定と一覧バッジ
- [x] i18n（ja / en）と spec 更新
- [x] JSONバックアップ（`itemsToJSON` / `jsonToItems` / `import_items_batch`）への `item_type` 追加（#973）
- [x] 期限カレンダー・期限通知（Edge Function）でも日用品を対象外にする
      （ダッシュボードは `dropExpiryForDailyGoods` で対応済み）
- [x] 日用品向けのダッシュボード最適化（期限系チップ・ソートの出し分け） <!-- issue:#998 -->

### v1.11 — 買い物中モード拡張（オフライン耐性 / 見込み合計金額 / カート軽量チェックオフ）

> 詳細: `docs/specs/features/shopping-mode.md`（既存の買い物中モード本体を追認 + 3件の拡張）

- [x] オフライン耐性強化: 購入確定・アラート追加のローカルキュー + 再接続時自動同期 <!-- issue:#981 -->
- [x] 見込み合計金額表示: 買い物リストの最安値ベース合算をモード上部に表示 <!-- issue:#982 -->
- [x] 「カートに入れた」軽量チェックオフ: `localStorage` ベースの端末内一時状態 <!-- issue:#983 -->

### v1.12 — バーコード即時消費（クイックコンシューム）

> 詳細: `docs/specs/features/quick-consume.md`（親 Issue: #924）

- [x] `BarcodeScanner` 呼び出し元に `onMatch` コールバックを追加し、既存アイテム一致判定を分岐 <!-- issue:#924 -->
- [x] `QuickConsumeSheet` molecule（1点使う / 一部使用 / 新規登録への脱出リンク）+ Story <!-- issue:#924 -->
- [x] 複数ロットFEFO選択（`expiry_date` 昇順で先頭ロットを対象にする、既存の
      `consumeItem`/#446 と同じ優先順位） <!-- issue:#924 -->
- [x] 既存 `useConsumeItem` / `consumeLot` への委譲（消費ロジック自体は変更しない） <!-- issue:#924 -->
- [x] 誤タップ用のUndo可能トースト（`useUndoableAction`、ダッシュボードの
      クイック消費と同一パターン） <!-- issue:#924 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#924 -->

### v1.13 — 食品ロス削減ダッシュボード＆週次ダイジェスト通知

> 詳細: `docs/specs/features/waste-reduction-dashboard.md`（親 Issue: #925）

- [x] migration: `waste_streaks` テーブル新設（RLS込み） <!-- issue:#925 -->
- [x] `computeWeeklyWasteDigest`（`src/types/stats.ts`）+ 単体テスト <!-- issue:#925 -->
- [x] 新規 Edge Function `send-waste-digest`（`pg_cron` 週次、月曜配信） <!-- issue:#925 -->
- [x] `WasteStreakBadge` atom + Story、統計ページへの組み込み <!-- issue:#925 -->
- [x] `NotificationSettings` に週次ダイジェストの受信トグルを追加 <!-- issue:#925 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#925 -->

### v1.14 — 棚卸し写真チェック（シェルフスキャン）

> 詳細: `docs/specs/features/shelf-scan.md`（親 Issue: #927）

- [x] 新規 Edge Function `shelf-scan`（Gemini Vision、`receipt-scan` のパターンを踏襲） <!-- issue:#927 -->
- [x] `src/lib/shelfScanMatch.ts`（在庫との差分マッチングロジック）+ 単体テスト <!-- issue:#927 -->
- [x] `ShelfScanCapturePage` ルート（保管場所選択 + カメラ起動） <!-- issue:#927 -->
- [x] `ShelfScanReviewPanel` organism（差分候補一覧 + 一括補正）+ Story <!-- issue:#927 -->
- [x] ダッシュボードの Scan メニューへの導線追加 <!-- issue:#927 -->
- [x] i18n `shelfScan` 名前空間 <!-- issue:#927 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#927 -->

### v1.15 — レシートレビューでの店舗別価格上昇アラート

> 詳細: `docs/specs/features/receipt-scan.md`「9. 拡張: レビュー画面での店舗別価格上昇アラート」節（親 Issue: #941）

- [x] レビュー画面の各行での商品名（完全一致）× `storeName` の直近単価クエリ追加 <!-- issue:#941 -->
- [x] 値上がりバッジ + ツールチップ UI（`ReceiptLineItemRow`） <!-- issue:#941 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#941 -->

### v1.16 — 開封後使用期限アラートのプッシュ/メール通知統合

> 詳細: `docs/specs/features/notifications.md`「拡張: 開封後使用期限アラートの通知統合」節（親 Issue: #967）

- [x] `isOpenedAlertDue` 相当のロジックを `supabase/functions/_shared/` へ移植 <!-- issue:#967 -->
- [x] `send-expiry-notifications` の対象抽出・本文テンプレートに開封後アラート分を追加 <!-- issue:#967 -->
- [x] 日用品（`item_type = 'daily_goods'`）を対象から除外 <!-- issue:#967 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#967 -->

### v1.17 — 類似アイテム名のマージ提案（表記揺れ対策）

> 詳細: `docs/specs/features/similar-item-suggestion.md`（親 Issue: #990）

- [x] `src/lib/similarItemMatch.ts`（正規化 + Levenshtein 距離）+ 単体テスト <!-- issue:#990 -->
- [x] `SimilarItemSuggestion` molecule + Story <!-- issue:#990 -->
- [x] `ItemForm`（新規登録時のみ）への組み込み <!-- issue:#990 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#990 -->

### v1.18 — 月次予算超過アラート

> 詳細: `docs/specs/features/budget-alert.md`（親 Issue: #991）

- [x] migration: `user_settings.monthly_budget numeric null` <!-- issue:#991 -->
- [x] `useBudgetStatus()` hook（既存の月別支出集計ロジックの当月抽出ラッパー） <!-- issue:#991 -->
- [x] `BudgetBanner` organism + Story <!-- issue:#991 -->
- [x] `SettingsPage` に予算入力欄を追加 <!-- issue:#991 -->
- [x] i18n キー追加 <!-- issue:#991 -->
- [x] テスト / CI 整備と PR CI グリーン化 <!-- issue:#991 -->

### v1.19 — CI: bun test カバレッジ回帰ゲート導入

> 親 Issue: #992。ユーザー向け機能ではないため spec ドラフトは作成しない（CI設定のみ）。

- [x] 現状のカバレッジ実測値を確認し、少し余裕を持たせた初期閾値を決定 <!-- issue:#992 -->
- [x] `bunfig.toml` の `[test]` に `coverageThreshold` を追加 <!-- issue:#992 -->
- [x] CI で意図的にカバレッジを下げて正しく失敗することを確認（ローカルで `bun test --coverage` を用いて検証） <!-- issue:#992 -->

### v1.20 — AI エージェント献立（献立タブ）

> 設計: `docs/specs/features/agent-menu.md`。Muse / dots などのエージェントが API で登録した献立を
> 日ごと（朝・昼・夜）に表示し、在庫と紐づけて「作った」で在庫を減らす。下部ナビの統計タブを置き換える。

- [x] migration: `menu_recipes` / `menu_recipe_ingredients` / `agent_api_tokens` + RLS + RPC
- [x] Edge Function `menu-api`（トークン認証、inventory / menus の GET・PUT・DELETE）
- [x] `useMenus` / `useAgentApiTokens` hook
- [x] 献立タブ `/menu`（日付切替・スワイプ・3 枠・レシピカード・食材の在庫紐づけと量変更・作った・削除）
- [x] JSON 取り込みダイアログ
- [x] 設定 `/settings/agent-api`（トークン発行・失効・説明文コピー）
- [x] 下部ナビの統計 → 献立、統計は設定からリンク
- [x] i18n `menu` 名前空間
- [x] テスト / CI グリーン化
- [x] レシピ 1 品ごとの写真（カード左にサムネイル、`menu-images` バケット）
- [x] API / 取り込みの置き換えで消えたレシピの画像オブジェクトの掃除（`cleanup-menu-images` を毎日実行）
- [x] エージェント API でレシピ画像を登録・削除（`PUT|DELETE /menu-api/recipes/{id}/image`、生バイナリ or base64 JSON）
- [x] レシピカードの不足食材を買い物リストへ追加（チェックして選択、追加済みは除外） <!-- issue:#1336 -->
- [x] 「作った」直後の取り消し（成功 toast の「元に戻す」で在庫と作った記録を戻す） <!-- issue:#1342 -->
- [x] 1 日分の不足食材をまとめて買い物リストへ追加（日単位で合算して不足判定、作ったレシピは除外） <!-- issue:#1347 -->
- [x] 今日から 7 日分の不足食材をまとめて買い物リストへ追加（日をまたいで合算、候補に日付付きレシピ名） <!-- issue:#1350 -->

### v2 — 多人数共有（Household Sharing）+ Alexa マルチユーザー対応

> 「Single user」制約を変更する根本方針変更。設計: `docs/specs/features/household-sharing.md`
> （親 Issue: #64 / #159）。実装は本セクションの順序（データ → RLS → 移行 → UI → Alexa）で
> 複数 PR に分割する。

- [x] migration: `households` / `household_members` / `household_invites` テーブル新設
      （`create_household` / `redeem_household_invite` RPC・`rls_household.test.sql` 込み。
      既存テーブルへの `household_id` 追加や RLS 切り替えは未実施、以降の PR で対応）
- [x] `redeem_household_invite` RPC（招待コードによる参加をアトミックに処理）
- [x] 共有対象テーブル（items, item_lots, categories, storage_locations, custom_units,
      consumption_logs, shopping_list_items, shopping_list_archive, shopping_list_templates,
      shopping_list_template_items, recipes, recipe_items, tags, items_to_tags）への
      `household_id` 追加 + RLS を `household_id` ベースに切り替え
- [x] Storage バケット（`item-images` / `location-photos`）のパスを `<household_id>/...` に変更 + RLS更新（既存オブジェクトの移行は `scripts/migrate-household-storage.ts`。本番は完了済み）
- [x] 既存ユーザーの個人世帯自動作成 + `household_id` バックフィル（データマイグレーション）
- [x] `useHousehold` / `useCreateHouseholdInvite` / `useRedeemHouseholdInvite` /
      `useRemoveHouseholdMember` / `useRenameHousehold` hook
      （メンバー削除・世帯名変更は `remove_household_member` / `rename_household` RPC 経由、owner のみ）
- [x] 世帯管理画面（`/_auth/settings/household`。メンバー・招待コードの表示、招待コード発行、コード参加、メンバー削除・世帯名変更（owner のみ））
- [x] pgTAP: `rls_household.test.sql` 新規 + 既存 RLS テストの household 対応更新
- [x] Alexa: Account Linking 設定 + Edge Function を service-role+USER_ID から
      anon key+JWT に変更（#159。コード側は #1166。Alexa Developer Console 側の設定は手動）
- [x] `docs/specs/features/auth.md` の「単一ユーザー」記述を更新
- [x] テスト / CI 整備と PR CI グリーン化

- [x] ダークモード <!-- issue:#65 -->
- [x] CSV / JSON エクスポート <!-- issue:#66 -->
- [x] Sentry など観測 <!-- issue:#67 -->
- [x] 定期購入予測 / 在庫推移グラフ（消費ペース予測・消費速度ランキングとして実装。#392 と統合） <!-- issue:#68 -->

---

## §11. 関連ドキュメント

- `docs/specs/overview.md`
- `docs/specs/architecture.md`
- `docs/specs/database.md`（Step 4 の SOT）
- `docs/specs/storybook.md`
- `docs/specs/features/auth.md`
- `docs/specs/features/inventory.md`
- `docs/specs/features/barcode.md`
- `docs/specs/features/expiry-alert.md`
- `docs/specs/features/master-data.md`
- `docs/specs/features/item-type.md`
- `docs/specs/features/storage.md`
- `docs/specs/features/shopping-list.md`
- `docs/specs/features/consumption-purchase.md`
- `docs/specs/features/meal-plan.md`
- `docs/specs/features/floor-plan-map.md`
- `docs/specs/features/notifications.md`
- `docs/specs/features/pwa.md`
- `docs/specs/features/i18n.md`
- `docs/specs/features/stats.md`
- `docs/specs/features/expiry-calendar.md`
- `.claude/skills/project/issue-sync/SKILL.md`（Issue 同期 Skill）
