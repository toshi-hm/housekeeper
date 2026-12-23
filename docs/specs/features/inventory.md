# Feature Spec: Inventory

## 概要

家庭内の備品・食料品を **アイテム単位** で記録・更新・消費する、housekeeper の中核機能。
バーコード / 画像 / 期限 / マスタ機能と密接に連動する。

## 数量モデル（重要）

| 列                 | 意味               | 例           |
| ------------------ | ------------------ | ------------ |
| `units`            | 残点数             | 牛乳 3 本    |
| `content_amount`   | 1 点あたりの内包量 | 1000.00      |
| `content_unit`     | 単位               | `mL`         |
| `opened_remaining` | 開封中 1 点の残量  | 350.00（mL） |

- `units = 3, content_amount = 1000, content_unit = 'mL', opened_remaining = 350`
  → 「1L 牛乳 3 本うち、1 本目が 350mL 残っている」
- `opened_remaining = null` は **すべて未開封**

### 表示トグル

ユーザーは item ごとに以下を切替可能（atom: `UnitToggle`）:

- **総量表示**: `2350 mL`（= `2 * 1000 + 350`）
- **点数表示**: `2 本 + 350 mL`

デフォルトは `user_settings.default_unit` と一致する単位での総量表示。

### 消費アルゴリズム

入力: `delta_amount: number`, `delta_unit: text`（item の `content_unit` と一致）

```
remaining = (units * content_amount) - (content_amount - (opened_remaining ?? content_amount))
        ≒ 在庫総量
delta_amount > remaining → エラー（在庫不足）

if opened_remaining is null:
    opened_remaining = content_amount

if delta_amount <= opened_remaining:
    opened_remaining -= delta_amount
else:
    rest = delta_amount - opened_remaining
    units -= 1                       -- 1 本目を使い切った
    full_consumed = floor(rest / content_amount)
    units -= full_consumed
    new_remaining = content_amount - (rest - full_consumed * content_amount)
    opened_remaining = new_remaining if new_remaining < content_amount else content_amount

if opened_remaining == 0:
    units -= 1
    opened_remaining = null   -- 全部未開封状態に戻る or 履歴扱い

if units < 0:
    エラー（バリデーション側で防ぐ）
```

ロジックは `src/lib/consume.ts` に純関数で実装し、`bun test` でテストする。

## 低在庫アラート (#230)

在庫が少なくなったことを、期限切れとは別の軸でユーザーに知らせる仕組み。

- `items.minimum_stock`（任意入力、`null` = 未設定）: アイテムごとに「これ以下になったら知らせてほしい」
  しきい値を `units`（点数）で設定する。`ItemForm` の入力欄から設定・変更でき、未入力のままなら
  アラート対象外（既存アイテムは全て `null`）。
- 判定: `units <= minimum_stock`（`minimum_stock` が `null` のアイテムは対象外）。
- ダッシュボード（`/_auth/`）: 判定に該当するアイテムを検索・カテゴリ・場所・期限の一覧フィルター
  にかかわらず対象として、低在庫バナー（件数・開閉可能な内訳・「まとめて買い物リストに追加」
  ボタン）を表示する。ただし「在庫0を隠す」トグル（`hideEmpty`）はこのバナーにも適用される
  （`lowStockItems` は `baseFiltered` から算出されるため）。期限切れ／期限間近バナー
  （`urgentItems`、`items` から直接算出）はこのトグルの影響を受けない点で挙動が異なる。
- 消費ペースからの予測残日数に基づく警告（`user_settings.low_stock_forecast_days`、#392）は、
  この `minimum_stock` ベースの警告とは別軸で、同一アイテムが両方に載る場合は低在庫バナー側を
  優先し予測バナー側では重複表示しない（詳細は `docs/specs/features/stats.md` 参照）。

## アイテム種別（食料品 / 日用品）

期限が意味を持たない日用品（洗剤・トイレットペーパー・電池など）を、期限入力なしで
登録し、ダッシュボードで食料品と分けて表示するための区分。種別は
「カテゴリの既定値（`categories.kind`）+ アイテム個別の上書き（`items.item_type`）」の
2層で持ち、純関数 `resolveItemType`（`src/types/item.ts`）で解決する。

- `ItemForm`: 実効種別が `daily_goods` のとき、期限日（`expiry_date`）と期限種別
  （`expiry_type`）の入力欄を描画せず、送信時にもこの2つを空で送る
- ダッシュボード（`/_auth/`）: 「すべて / 食料品 / 日用品」の種別タブ（`ItemTypeTabs`）で
  一覧を切り替える。アラートバナーはタブによらず全在庫を対象にする

仕様の全体は `docs/specs/features/item-type.md` を参照。

## 保管場所の自動サジェスト (#814)

新規登録時（`ItemForm` の `enableLocationSuggestion` prop、`NewItemPage` でのみ有効）、
過去に登録した同一商品があれば保管場所セレクトを自動で事前選択し、「買い足し」のような
頻出ケースでの手動選択の手間を減らす。

- `useSuggestedLocation`（`src/hooks/useSuggestedLocation.ts`）: バーコード完全一致 → 無ければ
  商品名の完全一致（大文字小文字無視）の順で、ログインユーザーの `items`（ソフトデリート除く）
  から直近更新（`updated_at` 降順）の `storage_location_id` を1件取得する。新規テーブルは
  持たず、`useBarcodeLookup` の DB優先ルックアップと同じ `items` テーブルを問い合わせる。
- 適用条件: バーコードスキャン成功時、または商品名フィールドからのフォーカスアウト時に照会し、
  ユーザーがまだ保管場所を一度も選択（クイック追加含む）していない間だけ、サジェストされた値を
  保管場所セレクトの表示・送信値として使う（実際の `items.storage_location_id` は未確定のまま
  保持し、setState をeffect内から呼ばない派生値として扱う）。ユーザーが一度でも手動選択したら、
  以降そのセッション中はサジェストを提案しない。
- UI: サジェストが適用されている間、セレクト下に小さく案内文言（`suggestedLocationHint`）を
  表示し、ユーザーの意図的な選択と誤認しないようにする。
- 既存アイテムの編集画面（`EditItemPage`）では `enableLocationSuggestion` を渡さないため対象外
  （実データが既に入っているため）。

## 棚卸し（在庫確認） (#375)

賞味期限が遠い/存在しない備品（非常食・防災用品・季節品・医薬品など）は期限アラートが出ないため、
実在庫と DB 上の数量が乖離しやすい。定期的な物理確認（棚卸し）を促す仕組み。

- `items.last_verified_at`（timestamptz）: アイテム詳細ページの「✅ 在庫確認済み」ボタンを押すと
  現在時刻で更新される。押した後は「確認しました（日付）」の表示に切り替わる。
- 「未確認」判定（純関数 `isItemUnverified` in `src/types/item.ts`）:
  - `last_verified_at` が `null`（一度も確認されていない）かつ `created_at` から
    30 日以上経過（`STOCKTAKE_NEW_ITEM_GRACE_DAYS`、固定値）
  - または `last_verified_at` から `user_settings.stocktake_alert_days` 日以上経過
    （デフォルト 90 日 = `DEFAULT_STOCKTAKE_ALERT_DAYS`。設定でカスタマイズ可能）
- ダッシュボード（`/_auth/`）: `user_settings.stocktake_alert_enabled` が true のとき、
  期限バナー・低在庫バナーの下に「⚠️ N 件のアイテムは在庫確認が必要です」バナーを表示し、
  対象アイテムの一覧を開閉可能な詳細（`<details>`）で表示する。新規アイテムの固定30日猶予と
  確認済みアイテムの設定日数が混在するため、バナーには単一の日数を表示しない。検索・カテゴリ・
  場所・期限・在庫0非表示などの一覧フィルターにかかわらず、在庫が残る全アイテムから算出する。
- 設定ページ（`/_auth/settings`）「棚卸し」セクション:
  - 棚卸しアラートを有効にする（`stocktake_alert_enabled`、デフォルト OFF）
  - 未確認とみなすまでの日数（`stocktake_alert_days`、1〜365、デフォルト 90）

## ユーザーストーリー

- 商品を追加できる（手入力 / バーコード）
- 商品を編集できる
- 商品を削除できる（確認ダイアログ必須）
- 商品を「使う」操作で消費量を減らせる
- 残量・期限・カテゴリ・場所が一覧で見える
- 名前・バーコード・カテゴリ・場所・期限ステータスで絞り込める
- 期限近い順 / 購入日順 / 作成日順でソートできる
- 「使い切り」状態の item を一覧から隠せる
- 一覧をグリッド表示 / コンパクトなリスト表示に切り替え、選択を端末に保存できる
- 在庫データを CSV / JSON でエクスポートできる（詳細は `consumption-purchase.md` の「エクスポート」参照）
- 「定期購入」フラグとしきい値を設定でき、消費して在庫がしきい値以下になると
  ショッピングリストへ自動的に追加される（#353。詳細は `docs/specs/features/shopping-list.md` 参照）
- パッケージに印字された賞味期限/消費期限をカメラで撮影し、認識した日付候補を確認・修正してから `expiry_date` に反映できる

## 賞味期限のカメラOCR読み取り（#493）

`ItemForm` の賞味期限フィールド横のカメラボタンから `ExpiryDateScanner` organism を起動する。

- カメラ取得は `BarcodeScanner` と同じ `@zxing/browser`（`BrowserMultiFormatReader`）のパターンを流用する
  （バーコードのデコード結果は使わず、映像取得・背面カメラ優先・複数デバイス切替のロジックのみ再利用）
- 日付認識には `tesseract.js`（クライアントサイドOCR）を使用する。Edge Function は経由しない
  （バーコードの外部API連携と異なり、外部サービスへの問い合わせが不要なため CORS の制約もない）
- `tesseract.js` はバンドルサイズが大きい（OCRコア・言語データで数MB）ため、**撮影ボタンを押したタイミングで
  動的 `import("tesseract.js")` により遅延ロードする**。`ItemForm` / `ExpiryDateScanner` 自体の初期バンドルには含まれない
- OCR実行後は認識した日付候補を **必ず編集可能な日付入力欄に表示** し、ユーザーが「この日付を使う」ボタンを押すまで
  `expiry_date` へは反映しない（自動確定はしない）
- 日付を認識できなかった場合や誤認識の場合は、同じ画面で直接日付を手入力できる（撮り直し導線もあり）
- カメラ権限拒否時・カメラなし時は、キーボードアイコンから完全に手入力のみのフォールバックに切り替えられる
- 日付文字列の解析（`YY.MM.DD` / `YYYY/MM/DD` / `YYYY-MM-DD` / `YYYY年MM月DD日` など）は
  `src/lib/expiryDateOcr.ts` の純関数 `parseExpiryDateFromOcrText` で行い、`bun test` でカバーする
- 既知の制約: OCR言語モデルは `eng`（数字・区切り文字のみをホワイトリスト指定）を使用しており、
  `tesseract.js` はデフォルトでOCRコア/言語データをCDNから取得するため、初回スキャン時はネットワーク接続が必要
  （完全オフライン対応は将来課題）

## 検索

ダッシュボード・マップ・献立の「在庫に紐づけ」は、同じ照合（`src/lib/itemSearch.ts`）を使う。

- 対象は名前とバーコード（献立の紐づけは名前だけ）。空白で区切ると、すべての語を含むものに絞る
- 全角/半角・大文字小文字・ひらがな/カタカナを区別しない
- 漢字は読みでも見つかる（ぎゅうにゅう → 牛乳）。読みは同ファイルの表に登録した語だけで、
  無い語は表に足す
- `useItems` は検索語をサーバーへ送らず、読み込んだ一覧を手元で絞り込む

## 画面・動線

| ルート                         | 役割                                           |
| ------------------------------ | ---------------------------------------------- |
| `/_auth/`                      | ダッシュボード（一覧・検索・フィルタ・ソート） |
| `/_auth/items/new`             | 追加（手入力 + バーコードスキャナ起動）        |
| `/_auth/items/$itemId`         | 詳細（残量・期限・操作ボタン・履歴）           |
| `/_auth/items/$itemId/edit`    | 編集                                           |
| `/_auth/items/$itemId/consume` | 消費フォーム（モーダルではなく独立ルート）     |

## コンポーネント

- organisms: `ItemList`, `ItemForm`, `ItemDetailView`, `ConsumeForm`, `ExpiryDateScanner`
- molecules: `ItemCard`, `ItemListRow`, `QuantityInput`, `ImageUploader`, `ImageLightbox`, `FilterChips`, `ConfirmDialog`
- atoms: `ExpiryBadge`, `QuantityDisplay`, `UnitToggle`, `ItemImage`, `EmptyState`, `ViewModeToggle`

## コスト管理（単価・在庫総額）

`item_lots.unit_price`（円単位の整数、任意入力）でロットごとの購入単価を記録できる（#342）。

- 入力: ロット追加フォーム（新規登録）／`PurchaseDialog`（買い物リストからの購入・追加購入時）。
  いずれも `ItemForm` の「購入単価」フィールドで、未入力なら `null`（未設定）のまま保存される。
- 編集: アイテム編集画面でロットを選択して単価を変更できる（ロット単位、`useUpdateLot`）。
- 表示: アイテム詳細ページの在庫情報に「在庫総額」を表示する（例: `¥450`）。
  単価が1件も設定されていないアイテムでは金額行自体を非表示にする。
  開封済みロットは残量比率で按分し、満額として表示しない。
  計算ロジックは `src/lib/inventoryValue.ts` の `computeInventoryValue`（純関数）。
- 集計: 統計ページ（`/_auth/stats`）に「カテゴリ別在庫金額」グラフを追加。単価未設定のロットは
  集計から除外される（`computeCategoryValueStats`、`src/types/stats.ts`）。
- 後方互換: 既存ロットは全て `unit_price = NULL`。`NULL` は「未設定」として扱い、金額計算・グラフ集計から
  除外する（0円として扱わない）。

## データ

`items` テーブル + `item_lots` + `consumption_logs` + `categories` + `storage_locations`。
スキーマは `docs/specs/database.md` 参照。

## API（hook）

| hook                 | 機能                                        |
| -------------------- | ------------------------------------------- |
| `useItems(filters?)` | 一覧（filter/sort 適用）                    |
| `useItem(id)`        | 詳細                                        |
| `useCreateItem`      | 追加                                        |
| `useUpdateItem(id)`  | 編集                                        |
| `useDeleteItem`      | 削除                                        |
| `useConsumeItem(id)` | 消費（楽観更新）                            |
| `useVerifyItem`      | 棚卸し確認（`last_verified_at` 更新）(#375) |

実装は `src/hooks/useItems.ts` を中心に、消費は `src/hooks/useConsumeItem.ts`、純粋ロジックは `src/lib/consume.ts`。

## バリデーション

- `name`: 必須・1〜120 文字
- `units`: 0 以上の整数
- `content_amount`: 0 より大きい数値、小数 2 桁まで
- `content_unit`: `user_settings` の許可単位リストに含まれること
- `opened_remaining`: `null` または `0 <= x <= content_amount`
- `expiry_date`: 過去日でも許容（既存履歴入力のため）
- `reorder_threshold`: `null` または 0 以上の整数（`auto_reorder = true` のときのみ入力可能）

## エラー

- 在庫不足での消費: フォーム側でブロック + 「最大量まで一括消費」ボタンで救済
- 削除確認のキャンセル: 何もしない
- ネットワーク失敗: トースト + リトライ

画像ライトボックスは `role="dialog"` / `aria-modal="true"` を持ち、表示時に閉じるボタンへ
フォーカスを移動する。Tabフォーカスをダイアログ内に閉じ込め、背景を `inert` にし、閉じた後は
起点要素へフォーカスを戻す。Escape・閉じるボタン・背景クリックで閉じられる。

## v1 範囲

- 既存 CRUD を新スキーマで全置換
- 消費機能 + 履歴記録
- フィルタ / ソート
- 削除確認
- 「使い切り」状態の表示制御

## Backlog

- ~~単位換算（mL ↔ L、g ↔ kg を自動）~~ → 実装済み（[#462](https://github.com/toshi-hm/housekeeper/issues/462)）。
  `src/lib/units.ts` に体積（mL/L）・重量（g/kg）の換算グループと純関数を実装し、消費フォーム
  （`/_auth/items/$itemId/consume`）で入力単位を切り替え可能に。内部の数量モデル・DBスキーマは
  変更せず、UI層でのみ `item.content_unit` へ換算してから消費アルゴリズムに渡す。
- 複数バーコード読取での一括追加
- バーコードと未紐付け item のサジェスト
