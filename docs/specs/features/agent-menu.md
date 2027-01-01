# Feature Spec: AI エージェント献立（献立タブ）

> 状態: 実装済み（v1.20、#1323）。本ドキュメントは要件定義 → UI/UX → 外部設計 → 詳細設計の
> 順で、実装前に決めた内容をまとめたもの。実装中に変えた点は「変更履歴」節に追記する。

## 0. 背景

Muse や dots などの AI エージェントに献立を考えてもらう機会が増えた。エージェントが考えた献立を
アプリの中で日ごとに見られるようにし、在庫と紐づけて「作ったら在庫を減らす」までつなげる。

既存の `/meal-plan`（v1.8、`meal-plan.md`）は「1 日 1 枠・登録済みテンプレートレシピの割り当て」で、
朝・昼・夜の区別も、食材の自由記述も、手順もない。今回はデータの形が違う（エージェントが作る
自由記述のレシピ）ので、**既存の `meal_plans` / `recipes` は変更せず、新しいテーブルで作る**。
既存の `/meal-plan` とダッシュボードの「今日の献立」カードはそのまま残す（統合は Backlog）。

---

## 1. 要件定義

### 1.1 機能要件

| ID  | 要件                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | 下部ナビの「統計」タブを外し、同じ位置に「献立」タブ（`/menu`）を置く。統計画面（`/stats`）は削除せず、設定画面からのリンクで開けるようにする                    |
| R2  | 献立画面は 1 日ずつ表示し、朝・昼・夜の 3 枠を縦に並べる                                                                                                         |
| R3  | 横スワイプ、または `<` `>` ボタンで前日・翌日に切り替える。「今日」に戻るボタンも置く。表示中の日付は URL（`?date=YYYY-MM-DD`）に持つ                            |
| R4  | 枠は空でもよい（朝ごはんを食べない日など）。空の枠は「登録なし」と表示する                                                                                       |
| R5  | 1 つの枠に複数のレシピ（主菜・汁物など）を登録できる                                                                                                             |
| R6  | レシピは料理名・説明・人数・食材（名前・量・単位）・手順・登録元エージェント名を持つ                                                                             |
| R7  | AI エージェントは HTTP API（Edge Function）で献立を登録・取得できる。認証にはアプリの設定画面で発行する個人用 API トークンを使う                                 |
| R8  | HTTP を呼べないエージェント向けに、エージェントが出力した JSON をアプリに貼り付けて登録する画面も用意する（API と同じ形式）                                      |
| R9  | 食材を在庫アイテムに紐づけられる・外せる。API で `item_id` を渡すか、同じ名前の在庫アイテムが 1 件だけあれば自動で紐づける                                       |
| R10 | レシピを削除できる（確認ダイアログあり）                                                                                                                         |
| R11 | 食材の量をアプリ上で変更できる                                                                                                                                   |
| R12 | 「作った」操作で、在庫に紐づいた食材の消費量を在庫から減らす。在庫が足りないときは確認してから、足りている食材だけ減らす。作った日時を記録し、二度目は確認を挟む |
| R13 | データは household 単位で共有する（既存方針どおり）                                                                                                              |

### 1.2 非機能要件

- モバイルファースト。タップ領域 44px 以上。スワイプは縦スクロールを邪魔しない（横移動が縦移動より大きいときだけ日付を切り替える）
- API トークンは平文で保存しない（SHA-256 ハッシュのみ保存、平文は発行時に 1 回だけ表示）
- エージェントの入力は信頼しない。Edge Function と RPC の両方で検証する（Zod + SQL 側の型・長さ制約）
- オフライン時の更新系は既存どおり `requireOnline()` で止める
- i18n（ja / en）、a11y（日付切替ボタンに aria-label、枠は見出し付きの section）

### 1.3 スコープ外（Backlog）

- 既存 `/meal-plan`・`meal_plans`・`TodayMealPlanCard` との統合
- 期間を選んで不足食材をまとめて買い物リストへ追加（v1 は「今日から 7 日分」固定、§2.1 #1350）
- 「作った」の後からの取り消し（直後の toast からの取り消しは §2.2、#1342）
- 間食などの 4 枠目、栄養計算
- MCP サーバー化（v1 は REST + トークン）

---

## 2. UI/UX

### 2.1 画面構成（`/menu`）

```
┌───────────────────────────────┐
│ 献立                [取り込み] │  ← ヘッダー。取り込み = JSON 貼り付け
│  <   12/8 (火)  今日   >       │  ← MenuDateNavigator（今日以外のとき「今日」ボタン）
├───────────────────────────────┤
│ ☀ 朝ごはん                     │
│   登録なし                     │  ← 空の枠
│ 🌤 昼ごはん                    │
│ ┌ 親子丼            Muse  ▾ ┐ │  ← MenuRecipeCard（折りたたみ）
│ └──────────────────────────┘ │
│ 🌙 夜ごはん                    │
│ ┌ 鮭の塩焼き        dots  ▴ ┐ │
│ │ 2人分 · 作った 12/8 19:02  │ │
│ │ 食材                        │ │
│ │  鮭 2切れ  [在庫: 鮭 ✓]  ✎ │ │  ← MenuIngredientRow
│ │  塩 少々   [在庫に紐づけ]   │ │
│ │ 手順 1. … 2. …             │ │
│ │ [作った]           [削除]   │ │
│ └──────────────────────────┘ │
└───────────────────────────────┘
```

- 日付切替: `<` / `>` ボタン、横スワイプ（しきい値 `SWIPE_THRESHOLD` = 72px、`src/lib/gesture.ts` を使う）
- 前後の日は先読み（prefetch）しておき、切り替えを速くする
- 読み込み中は Skeleton、エラー時は再試行ボタン
- 1 日の 3 枠がすべて空のときは、枠の上に「この日の献立はまだありません。エージェントに API で登録してもらうか、取り込みから JSON を貼り付けてください」と案内する
- 「この日の不足をまとめて買い物リストへ」（#1347、`DailyMenuShopping`）: 枠の上に置く。その日の全レシピの候補を 1 つのシート（`MenuShoppingSheet`）で選んで追加する
  - 候補の種類・既定の選択・「追加済み」の扱いは §2.2 の「不足分を買い物リストへ」と同じ
  - 「作った」記録のあるレシピは除く（在庫はもう減らしてあるため）
  - 同じ在庫を複数のレシピで使う場合は、減らす量を日単位で合算して不足を判定する。合算量は FEFO ロット 1 件ではなく集計在庫（全ロットの合計）と比べる（「作った」はレシピごとに FEFO ロットを取り直し、1 件目を使い切ったら次のロットから減らせるため。#1358）
  - 同じ名前・同じ在庫の候補は 1 件にまとめ、候補ごとに使うレシピ名を補足表示する
  - メモは「献立: <日付>」（例: 「献立: 12/8 (火)」）
  - 在庫一覧・買い物リスト（未購入）の取得前、候補が 0 件のとき、全枠が空のときはボタンを出さない
- 「今日から 7 日分の不足をまとめて買い物リストへ」（#1350、`WeeklyMenuShopping`）: 1 日分のボタンの下に置く。表示中の日付に関係なく、JST の今日から 7 日分（両端を含む）が対象
  - 期間の献立は `useMenuRange`（`menu_recipes` を `planned_date` の範囲で 1 クエリ取得）で取る
  - 判定は 1 日分と同じ（作ったレシピ除外・在庫ごとの合算・集計在庫基準・名前の統合）。日をまたいで同じ在庫を使う場合も合算する
  - 候補の補足のレシピ名に日付を付ける（例: 「12/15 (火) 鮭の塩焼き」）
  - シートの見出しは「<初日>〜<最終日> の食材を買い物リストへ」、メモは「献立: <初日>〜<最終日>」
  - 期間の献立の取得中・取得失敗時・候補が 0 件のときはボタンを出さない

### 2.2 レシピカード

- 折りたたみ時: 写真のサムネイル（左端、48px 角。未登録なら食器アイコン）、料理名、登録元（エージェント名バッジ）、作った済みバッジ
- 展開時: 説明、人数、食材リスト、手順（番号付き）、写真、操作ボタン
- 写真（§4.6）: 1 品につき 1 枚。展開時の「写真」欄で選択 / 撮影して登録・差し替え、削除（ConfirmDialog）
- 食材行: `名前 量 単位`。在庫に紐づいている場合はアイテム名と在庫状況（足りる / 不足）を表示。足りる / 不足は、同じレシピ内で同じ在庫に紐づく食材の消費量（`consume_amount` > 0 のもの）の合計を在庫の残量と比べて判定する（「作った」の在庫不足判定と揃える。#1341）。残量は「作った」と同じく、ロットがあれば FEFO ロット 1 件（期限が最も近い未消費ロット）の残量、ロットが無ければ集計在庫で計算する（`fetchFefoLotByItemId`、#1346）。「不足分を買い物リストへ」の不足判定も同じ基準。FEFO ロットの取得中は足りる / 不足を確定させず「確認中」と表示し、「不足分を買い物リストへ」も出さない（取得前に集計在庫で判定すると取得後に食い違うため。取得に失敗した場合は集計在庫で判定する。#1353）
  - 量の編集: 鉛筆アイコン → インラインで量・単位を変更 → 保存
  - 紐づけ: 「在庫に紐づけ」→ 在庫アイテム検索ピッカー（シート）→ 選択。紐づけ時は「在庫から減らす量（アイテムの単位）」も入力する。食材の単位とアイテムの単位が同じなら量をそのまま初期値にする
  - 紐づけ解除: ピッカー内の「紐づけを外す」
- 「作った」: 紐づいた食材の消費量を在庫から減らす。在庫不足があれば ConfirmDialog で不足一覧を出し「足りる食材だけ減らす」で続行する。足りない食材は減らさず、その件数を警告 toast で伝える。作った済みのレシピでは「もう一度在庫を減らしますか？」と確認する。紐づいた食材が 0 件なら、在庫は減らさず作った記録だけ付ける
- 「作った」の取り消し（#1342）: 減らせなかった食材がない成功時は、成功 toast に「元に戻す」を付ける（8 秒）。押すと減らした在庫を後に減らしたものから順に `undoConsumeItem` で戻し（消費履歴も消える）、`cooked_at` を「作った」前の値（作り直しなら前回の日時、初回なら null）に戻す。在庫がその間に別の操作で変わっていた場合は戻せず、その旨を error toast で伝える（一部だけ戻ることがある）。途中で失敗したときは toast が残り、「元に戻す」を押し直すと戻し済みの分を飛ばして残りと `cooked_at` だけを戻す。消費で自動追加された買い物リストの行は戻さない（既存のクイック消費の取り消しと同じ）。警告付き（減らせなかった食材あり）のときは取り消しを出さない
- 紐づけ先の在庫が削除済み（在庫はソフトデリートのため `item_id` は残る）の食材は、行に「紐づけた在庫は削除されています」と出して紐づけし直しを促す。「作った」では在庫不足として扱わず減らさない対象にし、件数を警告 toast で知らせる（#1334）。在庫一覧の取得前は「作った」を押せない
- 「削除」: ConfirmDialog（「作った」の記録があっても在庫は戻らないことを明記）
- 「不足分を買い物リストへ」（#1336）: 展開時、食材リストの下に表示する。候補は次のとおりで、候補が無ければボタンを出さない。「作った」記録のあるレシピでは出さない（在庫はもう減らしてあり、買い足す必要がない。1 日分のまとめ追加と揃える。#1359）
  - 在庫が足りない紐づけ済み食材（同じ在庫を使う食材の減らす量の合計で判定、#1341）→ 在庫アイテム名・`linked_item_id` 付きで追加（購入時に在庫へ統合できる）
  - 紐づけた在庫が削除済みの食材 → 食材名で追加
  - 在庫に紐づいていない食材 → 食材名で追加。調味料など手持ちのものが多いため既定では選ばない
  - 同じ名前・同じ在庫の候補は 1 件にまとめる。買い物リスト（未購入）に同名または同じ在庫の行があれば「追加済み」として選べない
  - ボタン → シートでチェックし、購入数量を調整して追加する（#1373）。不足候補の初期数量は `Math.ceil((required - available) / content_amount)`。`required` は対象レシピの `consume_amount` の合計、`available` は不足判定に使う在庫量で、どちらも在庫の `content_unit` に揃っている。食材の表示量・表示単位からは換算しない。単位換算済みの `consume_amount` が未設定なら、自動計算の候補にしない
  - 内容量が未設定・0 以下・非有限の場合や計算結果が非有限の場合は初期数量を 1 とする。未紐づけ・削除済み候補も初期数量は 1。数量は常に 1 以上、DB の integer 上限（2,147,483,647）以下の整数に収める
  - レシピ単位・1 日分・7 日分で同じ数量計算を使う。日・期間のまとめ追加では、対象期間の未調理レシピ全体で必要量を合算してから、集計在庫を一度だけ差し引く。例: 7 日分で卵が 18 個必要、在庫は開封済み 4 個、1 パック 10 個入りなら初期数量は 2
  - シートの購入数量欄は、選択済み・未追加の候補だけ編集できる。保存中は編集できない。入力欄を離れると空欄・0 以下は 1、小数は切り上げ、上限超過は上限へ補正する。シートを開いている間は在庫の再取得でも編集済み数量を維持し、開き直すと初期数量に戻す
  - 編集後の数量を `desired_units` として渡し、メモに「献立: <料理名>」を付ける。既存の `upsertShoppingItem` を 1 件ずつ呼ぶ（重複統合のロジックを流用）。一部失敗は件数を警告 toast で知らせる

### 2.3 設定画面

- 設定画面に「AI エージェント連携」セクション（新ルート `/settings/agent-api`）を追加
  - API エンドポイント URL（コピーボタン）
  - トークン一覧（名前・先頭 8 文字・最終使用日時・無効化ボタン）
  - トークン発行: 名前（例: Muse）を入力 → 平文トークンを 1 回だけ表示（コピーボタン、閉じると二度と見られない旨を表示）
  - 「エージェント向け説明をコピー」: API の使い方と JSON 形式を書いた説明文をクリップボードにコピー（エージェントに貼るため）
- 設定画面に「統計」へのリンクを追加（R1）

### 2.4 取り込み（JSON 貼り付け）

- `/menu` ヘッダーの「取り込み」→ ダイアログ。テキストエリアに JSON を貼る → 検証 → プレビュー（日付・枠・料理名の一覧）→ 登録
- 検証エラーは該当パスとメッセージを表示
- プレビューでは、取り込む日付の既存レシピを読み、書いた枠で削除されるもの（件数・作った記録あり・写真あり）を枠ごとに示し、全体の件数も警告する。削除されるものがあるときは登録ボタンを「置き換えて登録する」（destructive）にする。確認中は登録できない。確認に失敗したときは「書いた枠の既存レシピは削除される」旨を出したうえで登録できる（`MenuImportPreview`、`summarizeMenuImportReplacements`、#1354）

---

## 3. 外部設計

### 3.1 データ形式（API と取り込みで共通）

取り込みスキーマと上限値は `supabase/functions/_shared/menu-import-schema.ts` に定義し、
アプリと `menu-api` で共有する。Deno はルートの `deno.json` の import map で `zod` を解決し、
`menu-api` のデプロイでも `supabase/config.toml` の `import_map` で同じ設定を使う。

```jsonc
{
  "days": [
    {
      "date": "2026-12-09", // YYYY-MM-DD（必須）
      "meals": {
        // 書いた枠だけ置き換える。書かない枠はそのまま。[] はその枠を空にする
        "breakfast": [],
        "dinner": [
          {
            "name": "鮭の塩焼き", // 必須, 1-200 文字
            "description": "…", // 任意, ≤ 2000
            "servings": 2, // 任意, > 0
            "ingredients": [
              // 任意, ≤ 50 件
              {
                "name": "鮭", // 必須, 1-100
                "quantity": 2, // 任意, > 0
                "unit": "切れ", // 任意, ≤ 20
                "item_id": "uuid", // 任意。在庫アイテム ID（GET /inventory で取得）
                "consume_amount": 2, // 任意, > 0。item_id のアイテム単位で、作ったときに減らす量
              },
            ],
            "steps": ["…", "…"], // 任意, ≤ 30 件, 各 ≤ 1000
          },
        ],
      },
    },
  ],
  "source": "Muse", // 任意, ≤ 50。登録元エージェント名（API ではトークン名が既定値）
}
```

- `days` は 1〜31 件。同じ日付の重複は 400
- 置き換えのとき、その枠の既存レシピは削除する（作った済みのものも含む）
- `item_id` が household のアイテムでなければ無視して自動紐づけにまわす
- 自動紐づけ: `item_id` がない食材は、household の未アーカイブ在庫で名前（前後空白除去・大文字小文字無視）が一致するものが **ちょうど 1 件** のときに紐づける。`consume_amount` がなく、食材の `unit` とアイテムの `unit` が一致する場合は `quantity` を `consume_amount` にする

### 3.2 Edge Function `menu-api`

ベース URL: `${SUPABASE_URL}/functions/v1/menu-api`
認証: `Authorization: Bearer hkp_<token>`（`verify_jwt = false`。関数内でトークンを検証）

| メソッド・パス                        | 内容                                                                                                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET  /menu-api/inventory`            | 在庫一覧（`id, name, quantity, unit, expiry_date, item_type`）。献立作りの材料にする。未アーカイブのみ。`item_type` はカテゴリの既定まで含めた実際の種別（`food` / `daily_goods`）で、日用品の `expiry_date` は常に null |
| `GET  /menu-api/menus?from=&to=`      | 期間の献立（最大 31 日）。3.1 の形式 + 各レシピ・食材の `id`、`cooked_at`                                                                                                                                                |
| `PUT  /menu-api/menus`                | 3.1 の形式で登録（枠単位の置き換え）。`200 { "imported": { "days": n, "recipes": m }, "linked": k }`                                                                                                                     |
| `DELETE /menu-api/menus?date=&slot=`  | その日（slot 指定時はその枠）の献立を削除                                                                                                                                                                                |
| `PUT  /menu-api/recipes/{id}/image`   | レシピ画像の登録・差し替え（§3.2.1）                                                                                                                                                                                     |
| `DELETE /menu-api/recipes/{id}/image` | レシピ画像の削除。`200 { "deleted": true \| false }`（画像が無ければ false）                                                                                                                                             |

エラー: 401（トークンなし・無効・失効）、400（検証エラー、`{ error, issues: [{path, message}] }`）、
404（パス不明）、405、429（レート制限: 1 トークンあたり 60 リクエスト/分）、500。

- `PUT /menus` の応答には、書き込んだ枠のレシピ `recipes: [{ id, date, slot, position, name }]` も含める（画像登録に使う id を渡すため）。
  並びは日付 → 朝昼夜 → 位置。取り込み後の取得に失敗したときは 500 にせず `recipes` を省く（再送でレシピが作り直され id が変わるのを避ける）
- `GET /menus` の各レシピには `has_image`（画像の有無）を付ける。画像そのもの・パスは返さない

#### 3.2.1 レシピ画像（v1.20.2）

エージェントが生成した画像をそのまま登録する。

- 本文は次のどちらか
  - 画像そのもの（`Content-Type: image/jpeg | image/png | image/webp | application/octet-stream`）
  - JSON `{ "data": "<base64>" }`（`application/json`。標準 / URL-safe base64、`data:image/...;base64,` 付き、改行混じりも可）
- 形式は Content-Type ではなく先頭バイトで判定する（JPEG / PNG / WebP のみ）。5MB まで（バケットの上限と同じ）。再エンコードはしない
- URL を渡して関数に取りに行かせる形は受け付けない（任意の URL を取得すると SSRF の口になるため）
- 応答: `200 { "recipe_id", "content_type", "size" }`。
  エラー: 400（空・base64 不正・`data` なし）、404（レシピがない / 他の household）、409（同時に別の更新があった）、413（5MB 超）、415（未対応の Content-Type / 形式）
- 保存の手順はアプリの hook と同じ（§4.6）: 現在の `image_path` を読む → 新しいキーへ上書きなしでアップロード →
  `image_path` が読んだ値のままなら更新 → 失敗・競合なら新オブジェクトを消し、成功なら旧オブジェクトを消す

### 3.3 画面・ルート

| ルート                  | 内容                                       |
| ----------------------- | ------------------------------------------ |
| `/menu?date=YYYY-MM-DD` | 献立（日表示）。`date` 省略時は今日（JST） |
| `/settings/agent-api`   | AI エージェント連携設定                    |

---

## 4. 詳細設計

### 4.1 DB（migration `20261208100000_create_agent_menus.sql`）

```sql
create table public.menu_recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade, -- 作成者
  planned_date date not null,
  meal_slot text not null check (meal_slot in ('breakfast','lunch','dinner')),
  position integer not null default 0,
  name text not null check (char_length(name) between 1 and 200),
  description text check (description is null or char_length(description) <= 2000),
  servings numeric(6,2) check (servings is null or servings > 0),
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  source text check (source is null or char_length(source) <= 50),
  cooked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index menu_recipes_household_date_idx on public.menu_recipes(household_id, planned_date, meal_slot, position);

create table public.menu_recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.menu_recipes(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  position integer not null default 0,
  name text not null check (char_length(name) between 1 and 100),
  quantity numeric(12,2) check (quantity is null or quantity > 0),
  unit text check (unit is null or char_length(unit) <= 20),
  item_id uuid references public.items(id) on delete set null,
  consume_amount numeric(12,2) check (consume_amount is null or consume_amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index menu_recipe_ingredients_recipe_idx on public.menu_recipe_ingredients(recipe_id, position);
create index menu_recipe_ingredients_item_idx on public.menu_recipe_ingredients(item_id);

create table public.agent_api_tokens (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 50),
  token_prefix text not null,          -- 表示用（例: hkp_AbCd）
  token_hash text not null unique,     -- sha256(平文) の hex
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
```

- RLS: 既存 household パターン（`household_id = (select private.current_household_id())`、`to authenticated`）。
  `menu_recipe_ingredients` は親レシピと同じ household、`item_id` が非 null ならアイテムも同じ household であることを `with check` で確認（`recipe_items_household_all` と同じ形）
- `agent_api_tokens`: select / update は `user_id = auth.uid()`（自分のトークンだけ。update は失効用）。insert / delete はポリシーなし（RPC 経由のみ）
- `household_id` は既存トリガー `private.assign_current_household_id()` で埋める（`menu_recipes`、`agent_api_tokens`）。食材は親レシピから
- `updated_at` トリガー（`public.set_updated_at()`）
- 既存の MFA AAL の restrictive ポリシー（`20261010000001`）と明示 grant（`20261024000001`）・anon revoke（`20261024000002`）を新テーブルにも適用する
- 新しい security definer RPC には `private.mfa_access_allowed()` ガードを入れる（`20261019000001` 参照）

#### RPC

| 関数                                                                                                            | 種別                                        | 内容                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `private.import_menu_plan(p_household uuid, p_user uuid, p_payload jsonb, p_default_source text) returns jsonb` | security definer, `service_role` のみ実行可 | 3.1 の形式を 1 トランザクションで登録。枠の置き換え・`item_id` の household 検証・自動紐づけ。結果 `{days, recipes, linked}` を返す  |
| `public.import_menu_plan(p_payload jsonb) returns jsonb`                                                        | security definer, authenticated             | MFA ガード → `private.current_household_id()` と `auth.uid()` で上を呼ぶ（取り込み画面用）                                           |
| `public.create_agent_api_token(p_name text) returns jsonb`                                                      | security definer, authenticated             | MFA ガード → `hkp_` + base64url(32 バイト乱数) を生成し、hash を保存。`{id, token, token_prefix}` を返す（平文はここでしか返さない） |
| `private.resolve_agent_api_token(p_token_hash text) returns table(token_id, user_id, household_id, name)`       | security definer, `service_role` のみ       | 失効していないトークンを引き、`last_used_at` を更新                                                                                  |

JSON の形の検証は Edge Function（Zod）と取り込み画面（Zod）で行い、SQL 側は列の check 制約と、`days` 件数・枠名・配列型の最低限の検証を行う（不正なら `22023` で raise）。

### 4.2 Edge Function `supabase/functions/menu-api/`

- `index.ts`（ルーティング・CORS・認証）、`validation.ts`（Zod スキーマ。`src/types/menu.ts` と同じ内容を Deno 側に複製）、`auth.ts`（トークンの sha256 → `private.resolve_agent_api_token`）、`handler.test.ts` ほか
- Supabase クライアントは service role。すべてのクエリに `household_id` 条件を付ける（RLS が効かないため）
- `supabase/config.toml` に `[functions.menu-api] verify_jwt = false`
- レート制限は `_shared/rate-limit.ts` の仕組みを流用（キー: トークン ID）。流用できない場合はメモリ内カウンタで可（関数インスタンス単位）

### 4.3 フロントエンド

#### 型・hook（`src/types/menu.ts`, `src/hooks/useMenus.ts`, `src/hooks/useAgentApiTokens.ts`）

```ts
export type MealSlot = "breakfast" | "lunch" | "dinner";
export const MEAL_SLOTS = ["breakfast", "lunch", "dinner"] as const satisfies readonly MealSlot[];

export interface MenuIngredient {
  id: string; recipe_id: string; position: number; name: string;
  quantity: number | null; unit: string | null;
  item_id: string | null; consume_amount: number | null;
}
export interface MenuRecipe {
  id: string; planned_date: string; meal_slot: MealSlot; position: number;
  name: string; description: string | null; servings: number | null;
  steps: string[]; source: string | null; cooked_at: string | null;
  ingredients: MenuIngredient[];
}
export type MenuDay = Record<MealSlot, MenuRecipe[]>;
export const menuImportPayloadSchema: z.ZodType<…>; // 3.1 の形式
```

| hook                                                                            | 内容                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useMenuDay(date: string)`                                                      | `["menus", date]`。その日のレシピ + 食材を取得し `MenuDay` に整形。`prefetchMenuDay(qc, date)` も export                                                                                                                                                                                             |
| `useDeleteMenuRecipe()`                                                         | レシピ削除                                                                                                                                                                                                                                                                                           |
| `useUpdateMenuIngredient()`                                                     | `{ id, quantity?, unit?, item_id?, consume_amount? }` を更新                                                                                                                                                                                                                                         |
| `useCookMenuRecipe()`                                                           | `{ recipe, itemsById, force }` → 既存 `executeRecipe` を `{ items: [{item_id, amount: consume_amount}] }` に変換して呼び、在庫確認を通ったら、`cooked_at` が画面の値のままのときだけ `now()` に更新してから消費する（変わっていれば `MenuCookConflictError`、#1463）。戻り値は `ExecuteRecipeResult` |
| `useImportMenuPlan()`                                                           | `public.import_menu_plan` RPC                                                                                                                                                                                                                                                                        |
| `useAgentApiTokens()` / `useCreateAgentApiToken()` / `useRevokeAgentApiToken()` | トークン一覧・発行・失効                                                                                                                                                                                                                                                                             |

更新系は `requireOnline()`、成功時に `["menus"]` を invalidate。「作った」は `useExecuteRecipe` と同じキー群も invalidate する。

`src/types/supabase.ts` に新テーブル・RPC の型を追加する。

#### コンポーネント（Atomic Design）

| コンポーネント          | 層       | 役割                                                                  |
| ----------------------- | -------- | --------------------------------------------------------------------- |
| `MenuDateNavigator`     | molecule | `<` 日付 `>` と「今日」ボタン                                         |
| `MenuMealSection`       | molecule | 枠の見出し + 子（レシピカード列）or「登録なし」                       |
| `MenuIngredientRow`     | molecule | 食材 1 行。量のインライン編集、紐づけ状態の表示、ピッカーを開くボタン |
| `MenuItemLinkPicker`    | molecule | 在庫アイテム検索・選択・消費量入力・紐づけ解除（シート/ダイアログ）   |
| `MenuRecipeCard`        | organism | レシピ 1 件。食材・手順・「作った」（在庫不足確認つき）・削除         |
| `DailyMenuView`         | organism | 日付ナビ + スワイプ + 3 枠。`useMenuDay` と前後日の prefetch          |
| `MenuImportDialog`      | organism | JSON 貼り付け → 検証 → プレビュー → 登録                              |
| `AgentApiTokenSettings` | organism | 設定画面のトークン管理・エンドポイント・説明文コピー                  |

atoms / molecules / organisms にはすべて `.stories.tsx` と単体テストを付ける。

#### ルート・ナビ

- `src/routes/_auth.menu.tsx`（`validateSearch` で `date` を Zod 検証、不正なら今日）
- `src/routes/_auth.settings.agent-api.tsx`
- `src/routes/_auth.tsx`: `NAV_ROUTES` と下部ナビの `/stats` を `/menu`（アイコン `UtensilsCrossed`、ラベル `navMenu`）に置き換える
- 設定画面（`_auth.settings.tsx`）に「統計」と「AI エージェント連携」へのリンクを追加

#### i18n

新しい名前空間 `menu`（`src/locales/{ja,en}/menu.json`）。`navMenu` は既存のナビ文言と同じ名前空間に追加。

### 4.6 レシピ画像（v1.20.1）

- migration `20261209000001_menu_recipe_images.sql`
  - `menu_recipes.image_path text`（null 可）。check 制約で `<household_id>/<id>/<uuid>.(jpg|jpeg|png|webp)` だけを許す（別 household のオブジェクトを参照させない）
  - Storage バケット `menu-images`（private、5MB、jpeg/png/webp）。migration 内で `storage.buckets` に作成する
  - `storage.objects` ポリシー: 先頭フォルダが `private.current_household_id()` のものだけ select / insert / update / delete。aal2 の restrictive ポリシーにも `menu-images` を追加
- hook `src/hooks/useMenuRecipeImage.ts`
  - `uploadMenuRecipeImage`: レシピの `household_id` を取得 → `compressImageForUpload`（長辺 1280px・WebP）→ 毎回新しいキー（uuid）へ上書きなしでアップロード →
    `image_path` を「画面が把握している旧パスのままなら」更新 → 成功後に旧オブジェクトを削除。
    更新に失敗した / 0 行（他のメンバーが変更済み・レシピ削除済み）なら新オブジェクトを消す。既存オブジェクトは上書きしないので失敗しても元の写真は残る
  - `deleteMenuRecipeImage`: `image_path` がそのパスのままなら null → オブジェクト削除。0 行なら競合として何も消さない
  - 競合時は `MenuRecipeImageConflictError` を投げ、toast で知らせて献立を取り直す
  - `useSignedMenuRecipeImage`: signed URL（50 分キャッシュ、retry 1 回）。キーが毎回変わるので古い URL を使い回さない
  - `deleteMenuRecipe`（レシピ削除）は消した行の `image_path` を返させ、オブジェクトも消す
- コンポーネント: atom `MenuRecipeImage`（サムネイル。読み込み失敗時はアイコン）、`MenuRecipeCard` に既存 molecule `ImageUploader` を組み込む。
  画像未登録でのアップロード中は選択操作を隠して二重アップロードを防ぐ。署名 URL を取れない（オブジェクト欠損など）ときも削除ボタンを出す
- 孤立オブジェクトの掃除（migration `20261209100000_cleanup_orphan_menu_images.sql`）:
  API / 取り込みによる枠の置き換え、`DELETE /menu-api/menus`、アップロード後の DB 更新失敗などで参照が外れたオブジェクトは
  Edge Function `cleanup-menu-images` が毎日削除する
  - pg_cron `cleanup-menu-images-daily`（UTC 18:23 = JST 3:23）が `X-Cron-Secret` 付きで呼ぶ（Vault secrets は通知ジョブと共用）
  - 候補は `public.list_orphan_menu_images(p_limit, p_grace_hours)`（service_role 専用、security definer）:
    `menu-images` のうち、どの `menu_recipes.image_path` からも参照されておらず、作成から 24 時間を過ぎたもの（古い順、最大 1000 件）。
    猶予時間はアップロード直後でまだ `image_path` を更新していないオブジェクトを消さないため
  - 関数は 500 件ずつ Storage API で削除し、1 回の実行で最大 20 バッチ（残りは翌日）
  - アプリからの写真削除・差し替え・レシピ削除では従来どおりその場でも消す（掃除は取りこぼしの回収）
- API（`menu-api`）は `PUT|DELETE /recipes/{id}/image` で画像を扱う（§3.2.1、v1.20.2）。取り込み JSON（貼り付け画面）は画像を扱わない

### 4.4 テスト

- DB: `supabase/tests/database/` に pgTAP（RLS の household 分離、RPC の置き換え・自動紐づけ・他 household の `item_id` 無視、トークン hash 照合・失効）
- Edge Function: `handler.test.ts`（401/400/405/404、PUT・GET・DELETE の正常系、household 条件）
- hook: `useMenus.test.ts`、`useAgentApiTokens.test.ts`（既存のモックパターン）
- コンポーネント: 各 `.test.tsx` + Story
- ルート: `-_auth.menu.test.tsx`（日付切替・スワイプ）

### 4.5 実装の分担（オーケストレーション）

| ワーカー | 担当ファイル                                                                                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| backend  | `supabase/migrations/*`, `supabase/tests/*`, `supabase/functions/menu-api/*`, `supabase/config.toml`, `src/types/menu.ts`, `src/types/supabase.ts`, `src/hooks/useMenus*.ts`, `src/hooks/useAgentApiTokens*.ts`, `docs/specs/database.md` |
| frontend | `src/components/**`（新規 Menu*/AgentApiToken*）, `src/routes/**`, `src/locales/**`, `src/routeTree.gen.ts`                                                                                                                               |

frontend は 4.3 の型・hook のシグネチャを前提に実装する。backend はシグネチャを変える場合、frontend に連絡する。

---

## 変更履歴

- 2026-12-08: 初版（要件定義〜詳細設計）
- 2026-12-08: backend 実装で決めた点・変えた点
  - **service_role 用 public ラッパーを追加**: private スキーマは Data API（PostgREST）に公開されていないため、
    Edge Function から `private.*` を直接呼べない。service_role だけが実行できる
    `public.agent_api_resolve_token(p_token_hash)` / `public.agent_api_import_menu_plan(p_household, p_user, p_payload, p_default_source)`
    を用意し、中で private 関数を呼ぶ。private 関数自体は §4.1 のまま
  - **レート制限は DB で持つ**: `_shared/rate-limit.ts` の各関数は `auth.uid()` 前提で流用できないため、
    `agent_api_rate_limits` テーブル + `public.agent_api_check_rate_limit(p_token_id)`（service_role 専用、60 秒 60 リクエストの固定ウィンドウ）を追加
  - **トークンの household 照合**: `resolve_agent_api_token` は作成者がまだその household のメンバーであるときだけ返す（脱退・除外後のトークンを無効化）
  - **失効の取り消し不可**: `revoked_at` を一度入れたら戻せない（トリガー）。authenticated の grant は `token_hash` を除く列の select と `revoked_at` の update のみ
  - **「アイテムの unit」= `items.content_unit`**: 自動紐づけの単位一致判定と `consume_amount` の単位は `content_unit`（`recipe_items.amount` と同じ）。
    `GET /inventory` の `quantity` は残量（`units` × `content_amount`、開封中は `opened_remaining` を反映）、`unit` は `content_unit`
  - 明示の `item_id` で紐づけた食材にも「`consume_amount` が無く単位が一致すれば `quantity` を使う」を適用する。紐づかなかった食材の `consume_amount` は捨てる
  - API の補足: `GET /inventory` は `{ items: [...] }`、`GET /menus` は `{ days: [...] }`（レシピのある日だけ、日付順）、
    `DELETE /menus` は `{ deleted: n }` を返す。本文は 1MB まで（超えたら 413）。Zod の任意項目は `null` も受け付ける
  - Edge Function は `db.ts`（service role のデータアクセス。全クエリに `household_id` 条件）を分け、handler はそのインターフェース越しに呼ぶ（テストで差し替え）
- 2026-12-09: レシピ 1 品ごとの画像（§4.6）を追加
- 2026-12-09: エージェント API から画像を登録・削除できるようにした（§3.2.1）。`PUT /menus` の応答にレシピ id、`GET /menus` に `has_image` を追加
- 2026-12-09: レビュー対応（#1323）
  - `useCookMenuRecipe` の戻り値に `cookedAtFailed`（在庫を減らした後の `cooked_at` 記録失敗。throw せずキャッシュも更新する）と
    `unconsumedIngredientIds`（紐づいているが `consume_amount` が無く減らさなかった食材）を追加。消費対象があったのに全件失敗したときは `cooked_at` を記録しない
  - 明示の `item_id` もアーカイブ済みアイテムは無視して自動紐づけにまわす
  - 量は 0.01〜9999999999.99（人数は 0.01〜9999.99）。check 制約違反・数値あふれの 400 は制約名を出さない汎用メッセージ
  - 同じ枠への同時取り込みは `pg_advisory_xact_lock` で直列化する
- 2026-12-13: 1 日分の不足食材をまとめて買い物リストへ追加（§2.1、#1347）。「作った」記録のあるレシピは候補から除く
- 2026-12-14: 献立カードの在庫表示を、FEFO ロットの取得中は「確認中」にして足りる / 不足と買い物候補を確定させないようにした（§2.2、#1353）
- 2026-12-14: 取り込みプレビューで、置き換えで削除される既存レシピ（作った記録・写真あり）を示すようにした（§2.4、#1354）
- 2026-12-15: 買い物シートを開いている間に候補が変わったとき、初めて出た候補にだけ既定の選択を足すようにした。1 日分のまとめ追加は、候補が 0 件になったらシートを閉じる（候補が戻っても勝手に開かない）（§2.1 / §2.2、#1360）
- 2026-12-15: 今日から 7 日分の不足食材をまとめて買い物リストへ追加（§2.1、#1350）。日をまたいで同じ在庫を使う場合も合算する
- 2026-12-16: 1 日分・7 日分のまとめ追加の不足判定を、FEFO ロット 1 件ではなく集計在庫（全ロットの合計）基準にした（§2.1、#1358）
- 2026-12-16: 同じ名前の買い物候補をまとめるとき、理由の優先度（不足 > 削除済み > 未紐づけ）が高い方を残すようにした（§2.1 / §2.2、#1368）
- 2026-12-16: 取り込みプレビューは、既存レシピを取り直している間（前回のキャッシュがあっても）確認中として登録できないようにした（§2.4、#1369）
- 2026-12-16: 取り込み成功後の献立の取り直しから、取り込みプレビューの既存レシピを外した。送信ボタンが一瞬「置き換えて登録する」に変わらないようにする（§2.4、#1361）
- 2026-12-16: 「作った」記録のあるレシピのカードでは「不足分を買い物リストへ」を出さないようにした（§2.2、#1359）
- 2026-12-22: 献立の不足量と内容量から購入数量を計算し、追加前のシートで変更できるようにした。レシピ単位・1 日分・7 日分の追加で共通の計算を使う（§2.2、#1373）
- 2026-12-25: 「作った」は、在庫を減らす前に `cooked_at` を条件付きで記録するようにした。世帯の 2 人が同じ献立で押しても在庫は一度しか減らない。後から押した側には「もう一度在庫を減らしますか？」と確認する。`cookedAtFailed` は廃止（§2.2、#1463）
