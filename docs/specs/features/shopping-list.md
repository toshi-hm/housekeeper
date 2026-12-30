# Feature Spec: Shopping List

## 概要

買い物予定リスト。自由入力で追加できるほか、既存 item の「補充」操作からも自動追加できる。
購入完了で `items` 行を生成して在庫に反映する。

`items.auto_reorder = true` のアイテムは、消費操作（`consumeLot` / 全消費）の結果
`units` が `reorder_threshold`（NULL の場合は 0）以下になったタイミングで、
重複がなければ自動的に shopping list へ追加される（#353）。加えて、
`items.reorder_lead_days` を設定したアイテムは、個数がしきい値を超えていても
消費ペース予測（`computeConsumptionPaceForecast`）の予測残日数がこの日数以下に
なった時点でも自動追加される（`reorder_threshold` とは独立したOR条件、#853。
減りが速いアイテムを個数の減りを待たずに拾うための補完で、未設定なら従来通り
個数しきい値のみで判定する）。

## ユーザーストーリー

- 自由入力で買うものを追加できる
- 既存 item の詳細から「補充」ボタンで shopping list に追加できる
- 行を購入済みにすると、数量・単位・期限を入力するモーダルが開き、`items` 行が作成される。
  数量の初期値は行の希望数（`desired_units`）にする（#1415）
- 「購入済みをクリア」を実行すると、購入済み行は完全削除ではなく `shopping_list_archive` へ
  アーカイブされ、設定 > 購入履歴から「いつ・何を・いくつ」買ったか振り返れる（#365）
- 履歴の各行から「再購入」でショッピングリスト（planned）に戻せる
- 「定期購入」を設定したアイテムは、消費して在庫がしきい値以下になると自動でリストに追加される
- 自動追加された行には「🔁 自動追加」バッジが表示される

## 画面

| ルート                             | 役割                             |
| ---------------------------------- | -------------------------------- |
| `/_auth/shopping`                  | 一覧（planned / purchased タブ） |
| `/_auth/settings/purchase-history` | 購入履歴（アーカイブ、日付別）   |

主要 organism: `ShoppingList`, `ShoppingForm`, `PurchaseDialog`
主要 molecule: `ShoppingRow`, `PurchaseHistoryRow`

### 購入ダイアログの既存アイテム統合時の初期値

`linked_item_id` で統合先のアクティブなアイテムが分かる場合、`PurchaseDialog` は
そのアイテムの現在値をフォームへ転記する: カテゴリ・保管場所・メモ・最低在庫・自動補充・
自動補充の日数しきい値・開封後の使用日数・保証期限・期限種別・**種別（食料品/日用品）**・**内包量/単位**・**タグ**・**購入店**（直近ロットの値）。

- 内包量はロット残量の基準のため変更不可（`disableContentAmount`）。items へは書き戻さない
- 種別・タグは送信時に統合先アイテムへ反映する（種別は `mergeableItemFieldsFromForm`、
  タグは `items_to_tags`）。購入店は新規ロットの `store_name` として保存される
- オフラインキュー経由の購入ではタグ変更は反映されない（キューは購入入力のみを保持するため）

## データ

`shopping_list_items` / `shopping_list_archive`（`docs/specs/database.md` 参照）

## API（hook）

| hook                           | 機能                                                                     |
| ------------------------------ | ------------------------------------------------------------------------ |
| `useShoppingList(status)`      | 一覧                                                                     |
| `useUpsertShoppingItem()`      | 追加 / 編集（購入履歴からの「再購入」もこの hook を再利用する）          |
| `useDeleteShoppingItem(id)`    | 削除                                                                     |
| `usePurchaseShoppingItem(id)`  | 購入完了（item 作成 + 行を `purchased` に）                              |
| `useDeleteAllPurchasedItems()` | 「購入済みをクリア」（`shopping_list_archive` へアーカイブしてから削除） |
| `usePurchaseHistory()`         | 購入履歴一覧（`shopping_list_archive`、`archived_at desc`）              |

`usePurchaseShoppingItem` は **トランザクション的に**:

1. `items` に行を作成（フォーム入力値）
2. `shopping_list_items` を `status='purchased'`, `purchased_at=now()`, `created_item_id=新id` に更新

両方のテーブルに `user_id` が乗っているので RLS は問題なし。失敗時はトーストで通知し、片方だけ成功した場合のリカバリ手順も `notes` に残せる UI を用意する。

`purchaseShoppingItem`（`src/hooks/useShoppingList.ts`）には新規作成 / `linked_item_id`一致
（アクティブ・削除済み復活）/ バーコード一致（アクティブ・削除済み復活）の計5パスがあり、
いずれも最後の「行を `purchased` に更新」ステップがネットワーク瞬断等で失敗すると、
shopping 行は `planned` のまま残り同じ購入操作がリトライされ得る。既存アイテム統合4パスは
`createLot`（ロット作成）が成功した後に `created_item_id` を対象アイテムへ予約し、リトライ時
は既に同じ対象アイテムへ予約済みであれば `createLot` をスキップすることで、リトライによる
在庫ロットの二重作成を防ぐ（完了後にマーカーを立てる方式。予約を先に立てると、予約直後に
`createLot` 自体が失敗した場合にロットが永久に作られなくなるため）。新規作成パスは対象
アイテムが常に新規のため「ロットの有無」自体を冪等化の目印にできる（#211: 新規作成パス、
#912: 4つの既存アイテム統合パス）。

### 購入時のバーコード照合（#1414）

バーコード照合は UPC-A（12桁）・JAN-13（13桁）・GTIN-14（14桁）の先頭ゼロに
よる表記違いを同一商品として扱う。アクティブなアイテムにはロットを積み増し、
削除済みのアイテムは `expired_waste` を除いて復活させる。復活時も過去の購入ロットは
残し、残量だけをゼロにしてから今回の購入ロットを追加する。保管場所の提案も同じ
照合候補を使う。

### 削除の取り消し（#1384）

削除は従来どおり物理削除する。DB の DELETE トリガーが削除直前の行を
`private.deleted_shopping_items` に保存し、取り消しは `restore_shopping_item(p_id)`
RPC で復元する。クライアントは ID だけを渡す。作成者 `user_id`、`auto_added`、
作成日時、購入状態を含む全フィールドは DB の保存値を使うため、別の世帯メンバーが
取り消しても元の作成者を維持し、復元内容や作成者を偽装できない。

保存行の参照と復元には現在の世帯所属・MFA が必要で、復元 INSERT にも通常の
参照先・世帯・MFA の RLS が適用される。保存行の消費と INSERT は同一トランザクションで、
一意制約や参照先の変更で復元に失敗しても保存行を失わない。保存から1日以上経つと
復元できず、古い保存行は次の削除時に消去する。世帯削除時も保存行を消去する。
通常の新規追加・編集では従来の作成者偽装防止を維持する。復元対象の保存行が
並行操作で消費されていた場合は復元を拒否し、操作した人を作成者として追加しない。

UI の取り消し猶予は6秒。削除・取り消しはオンライン時のみ実行し、購入・追加用の
オフラインキューには保存しない。migration 適用前に削除した行には保存値がないため
取り消せない。

### 購入済みクリア → アーカイブ（#365）

`useDeleteAllPurchasedItems()` は `archive_purchased_shopping_items` RPC を呼び出す。RPC内の
単一トランザクションで `status='purchased'` の行を `DELETE ... RETURNING` し、その結果を
`shopping_list_archive` へinsertする。insert失敗時はdeleteもrollbackされる。並行実行時も
各元行を一度しかdeleteできないため二重アーカイブにならず、成功後の再実行は0件処理となる。
`archived_at` は同一RPC内の全行で同じ時刻を使う。アーカイブ中は削除取り消し用の
保存を行わないため、`restore_shopping_item` からの復活と二重アーカイブを防ぐ。
保存を抑止するフラグは RPC 終了時に元の値へ戻し、通常の削除の取り消しを妨げない。

購入履歴ページ（`/_auth/settings/purchase-history`）は `usePurchaseHistory()` で
`shopping_list_archive` を `archived_at desc` で取得し、`archived_at` のローカル日付（日単位）で
グループ化して表示する。各行の「再購入」ボタンは `useUpsertShoppingItem()` を呼び出し、
既存の planned 行との重複統合ロジック（`findDuplicatePlannedItem`）をそのまま利用する。

`linked_item_id` を伴わない自由入力の重複統合は、`upsertShoppingItem` のクライアント側チェック
（`findDuplicatePlannedItem`）に加えて `(user_id, lower(trim(name)))` の部分一意index
（`planned` かつ `linked_item_id is null` の行のみ対象、#766）でDB側もバックストップする。
複数端末からのほぼ同時追加でクライアント側チェックをすり抜けた場合、最終的な insert が一意制約
違反（23505）になり、その場合は競合相手の行を再取得して統合をリトライする（`linked_item_id`
一致の場合の既存の一意制約 `shopping_planned_linked_item_unique` も同じリトライで守られる）。

### 定期購入の自動追加（#353）

- `items.auto_reorder`（boolean, default false）と `items.reorder_threshold`（int, nullable）で制御する
- トリガー元: `consumeLot`（`src/hooks/useItemLots.ts`）・`bulkConsumeItems`（`src/hooks/useItems.ts` の全消費）
- 判定: 消費後に対象アイテムを再取得し、`auto_reorder = true` かつ次の**いずれか**を満たせば追加対象
  1. `units <= (reorder_threshold ?? 0)`（個数しきい値）
  2. `items.reorder_lead_days`（int, nullable、#853）が設定されていて、直近30日の
     `consumption_logs` から `computeConsumptionPaceForecast`（`src/types/stats.ts`）で
     算出した予測残日数がその値以下（消費ペース予測。個数条件を満たしている場合は
     ログ取得自体を行わない）
- 重複防止: 追加前に既存 `planned` 行を `findDuplicatePlannedItem`（同一 `linked_item_id`、
  または同名）で確認し、一致する行があれば新規行を作らず `desired_units` をインクリメントして
  統合する（#829: 自由入力済みの同名手動行と別行に分裂していた問題の修正）。ただし、同じ
  アイテムに紐づく自動追加済みの行（`auto_added = true`）には加算しない（#1459: しきい値以下の
  まま使い続けると、消費のたびに希望数が増えていた問題の修正）。同名でも、別々のアイテムに
  紐づく行は統合しない（#1525: 購入した在庫が相手のアイテムに入るため）。統合ロジックは
  `src/lib/shoppingDuplicates.ts` に切り出し、手動追加（`upsertShoppingItem`）と共有する。
  select と insert の間に別端末や手動追加が競合した場合の一意制約違反（23505）は、統合を
  再試行することでカバーする（実装: `src/lib/autoReorder.ts` の `maybeAutoReorder`）
- 失敗時は非致命（コンソール警告のみ）とし、消費操作自体は失敗させない
- 取り消し（#1470）: 消費を「元に戻す」と、その消費で自動追加した行を削除する。既存の行に加算して
  いた場合は、加算前の希望数・紐づけ・バッジに戻す（`undoAutoReorder`）。変更内容は元に戻せる間だけ
  画面側で保持し、DB には記録しない。次の場合は行を変更しない
  - 自動追加のあとに編集・購入された（`updated_at` が変わっている）
  - 自動追加のあとに、同じアイテムをさらに消費している
- UI: 自動追加時に `shopping_list_items.auto_added = true` を保存し、その行だけに
  `ShoppingRow` の「🔁 自動追加」バッジを表示する。現在のitem設定から推測しないため、
  手動補充の誤表示や設定変更後の表示変化を起こさない
- 店舗別価格ヒント: `linked_item_id` を持つ行について、店舗別価格比較（`useStorePriceComparisons`、
  #697、`docs/specs/features/stats.md`）に2店舗以上のデータがあれば `ShoppingRow` に
  「◯◯店が最安（¥X）」を小さく表示する。新規テーブル・Edge Functionは追加せず、既存の集計を
  買い物リスト画面から参照するのみ（#854）

### 「一緒に買われることが多い」レコメンド（#1009）

- アイテムを買い物リストに追加すると、過去に同じ「購入完了」操作でまとめて
  `shopping_list_archive` へアーカイブされた（＝同じ買い物で一緒に買われた）商品名を
  頻度順（既定上位2件）でチップ表示し、ワンタップで追加できる
- 新規テーブル・Edge Functionは追加しない。既に取得済みの `usePurchaseHistory()`
  （`shopping_list_archive`）をそのまま再利用する
- 集計ロジック: `buildCooccurrenceSuggestions`（`src/lib/shoppingCooccurrence.ts`）。
  `archive_purchased_shopping_items()` RPC が同一バッチの全行に同じ `archived_at`
  （`statement_timestamp()`）を書き込むことを利用し、`archived_at` の一致を「同じ購入」の
  キーとする。対象アイテムと同じバッチに含まれていた他の商品名の頻度を集計し、既に
  リストにある商品名と対象アイテム自身は除外する
- UI: `CooccurrenceSuggestion`（molecule）。表示専用で、チップタップ時は既存の
  `useUpsertShoppingItem()` をそのまま呼ぶ（重複統合ロジックも共有される）。✕ボタンで
  手動的に非表示にできる

## バリデーション

- 献立からの追加（#1373）: 不足量を内容量で割って切り上げたパック数を `desired_units` の初期値とし、追加前のシートで調整できる。未紐づけ・削除済み食材と、内容量から計算できない候補の初期値は 1。日・7 日分のまとめ追加でも必要量を合算し、在庫を差し引いてからパック数を求める。詳細は `agent-menu.md` §2.2

- `name`: 必須、1〜120 文字
- `desired_units`: 1 以上の整数

## エラー

- 購入完了後に items 作成失敗 → ロールバック扱いでトースト + shopping 行は `planned` のまま

## 購入ダイアログ

- 購入日の初期値は今日（#1562）
- 今の値を表示した既存アイテムへの購入では、選んだ写真に差し替える。バーコードでまとめた
  場合や復活した場合は、今の写真を見せていないため変えない（#1559）
- オフラインの購入を送る前に行が消えていたら、確定した時点の紐づけ先へ加算する（#1561）

## v1.1 範囲

- 自由入力 + 補充
- 購入完了で items 化
- planned/purchased タブ
- 定期購入の自動追加（#353）

## v1.2 範囲

- 購入済みクリア時のアーカイブ保存（`shopping_list_archive`）
- 設定 > 購入履歴ページ（日付別グループ表示、再購入）

## v1.3 範囲

- 「一緒に買われることが多い」レコメンド（#1009）

## Backlog

- 共有リスト（家族）
- 通知（買い忘れ）
