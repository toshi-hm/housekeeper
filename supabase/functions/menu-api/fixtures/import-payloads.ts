/**
 * 献立取り込み JSON の検証ケース（#1372）。
 *
 * アプリ（src/types/menu.ts の menuImportPayloadSchema）と menu-api（./validation.ts）は
 * _shared/menu-import-schema.ts のスキーマを共有する。このファイルを両ランタイムで読み、
 * 同じペイロードを同じように受理・拒否すること（エラーの path も含めて）を確かめる。
 *
 * どちらのランタイムからも読めるよう、import を持たない素の TS にしておく。
 */

export interface MenuImportPayloadCase {
  name: string;
  payload: unknown;
  /** 拒否されるときのエラー path（formatIssuePath 形式、重複なし・昇順）。受理なら空配列 */
  errorPaths: string[];
}

const DATE = "2026-12-08";

const recipe = (overrides: Record<string, unknown> = {}) => ({ name: "鮭の塩焼き", ...overrides });
const ingredient = (overrides: Record<string, unknown> = {}) => ({ name: "鮭", ...overrides });
const day = (meals: Record<string, unknown>, date = DATE) => ({ date, meals });
const dinner = (...recipes: unknown[]) => ({ days: [day({ dinner: recipes })] });
const dates = (count: number) =>
  Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, 1 + index));
    return date.toISOString().slice(0, 10);
  });

export const menuImportPayloadCases: MenuImportPayloadCase[] = [
  // ---- 受理 ----
  { name: "最小（料理名だけ）", payload: dinner(recipe()), errorPaths: [] },
  {
    name: "すべての項目を上限ちょうどで埋める",
    payload: {
      source: "s".repeat(50),
      days: [
        day({
          breakfast: [],
          lunch: [recipe()],
          dinner: [
            recipe({
              name: "n".repeat(200),
              description: "d".repeat(2000),
              servings: 9999.99,
              steps: Array.from({ length: 30 }, () => "s".repeat(1000)),
              ingredients: Array.from({ length: 50 }, () =>
                ingredient({
                  name: "i".repeat(100),
                  quantity: 9999999999.99,
                  unit: "u".repeat(20),
                  item_id: "0b7f6f3e-6d1a-4c55-9a0b-1f2e3d4c5b6a",
                  consume_amount: 0.01,
                }),
              ),
            }),
          ],
        }),
      ],
    },
    errorPaths: [],
  },
  {
    name: "null の任意項目",
    payload: {
      source: null,
      days: [
        day({
          dinner: [
            recipe({
              description: null,
              servings: null,
              steps: null,
              ingredients: [
                ingredient({ quantity: null, unit: null, item_id: null, consume_amount: null }),
              ],
            }),
          ],
        }),
      ],
    },
    errorPaths: [],
  },
  {
    name: "31 日分",
    payload: { days: dates(31).map((date) => day({ dinner: [recipe()] }, date)) },
    errorPaths: [],
  },
  {
    name: "前後の空白を除くと 200 文字の料理名",
    payload: dinner(recipe({ name: ` ${"n".repeat(200)} ` })),
    errorPaths: [],
  },

  // ---- 拒否 ----
  { name: "days が空", payload: { days: [] }, errorPaths: ["days"] },
  { name: "days が無い", payload: {}, errorPaths: ["days"] },
  {
    name: "32 日分",
    payload: { days: dates(32).map((date) => day({ dinner: [recipe()] }, date)) },
    errorPaths: ["days"],
  },
  {
    name: "日付の重複",
    payload: { days: [day({ dinner: [recipe()] }), day({ lunch: [recipe()] })] },
    errorPaths: ["days[1].date"],
  },
  {
    name: "実在しない日付",
    payload: { days: [day({}, "2026-02-30")] },
    errorPaths: ["days[0].date"],
  },
  { name: "未知の枠名", payload: { days: [day({ snack: [] })] }, errorPaths: ["days[0].meals"] },
  {
    name: "空白だけの料理名",
    payload: dinner(recipe({ name: "   " })),
    errorPaths: ["days[0].meals.dinner[0].name"],
  },
  {
    name: "料理名 201 文字",
    payload: dinner(recipe({ name: "n".repeat(201) })),
    errorPaths: ["days[0].meals.dinner[0].name"],
  },
  {
    name: "説明 2001 文字",
    payload: dinner(recipe({ description: "d".repeat(2001) })),
    errorPaths: ["days[0].meals.dinner[0].description"],
  },
  {
    name: "人数 0",
    payload: dinner(recipe({ servings: 0 })),
    errorPaths: ["days[0].meals.dinner[0].servings"],
  },
  {
    name: "人数 10000",
    payload: dinner(recipe({ servings: 10000 })),
    errorPaths: ["days[0].meals.dinner[0].servings"],
  },
  {
    name: "手順 31 件",
    payload: dinner(recipe({ steps: Array.from({ length: 31 }, () => "s") })),
    errorPaths: ["days[0].meals.dinner[0].steps"],
  },
  {
    name: "手順 1 件が 1001 文字",
    payload: dinner(recipe({ steps: ["s".repeat(1001)] })),
    errorPaths: ["days[0].meals.dinner[0].steps[0]"],
  },
  {
    name: "食材 51 件",
    payload: dinner(recipe({ ingredients: Array.from({ length: 51 }, () => ingredient()) })),
    errorPaths: ["days[0].meals.dinner[0].ingredients"],
  },
  {
    name: "食材名 101 文字",
    payload: dinner(recipe({ ingredients: [ingredient({ name: "i".repeat(101) })] })),
    errorPaths: ["days[0].meals.dinner[0].ingredients[0].name"],
  },
  {
    name: "単位 21 文字",
    payload: dinner(recipe({ ingredients: [ingredient({ unit: "u".repeat(21) })] })),
    errorPaths: ["days[0].meals.dinner[0].ingredients[0].unit"],
  },
  {
    name: "量が 0.01 未満",
    payload: dinner(recipe({ ingredients: [ingredient({ quantity: 0.001 })] })),
    errorPaths: ["days[0].meals.dinner[0].ingredients[0].quantity"],
  },
  {
    name: "減らす量が上限超え",
    payload: dinner(recipe({ ingredients: [ingredient({ consume_amount: 10000000000 })] })),
    errorPaths: ["days[0].meals.dinner[0].ingredients[0].consume_amount"],
  },
  {
    name: "在庫 id が UUID でない",
    payload: dinner(recipe({ ingredients: [ingredient({ item_id: "item-salmon" })] })),
    errorPaths: ["days[0].meals.dinner[0].ingredients[0].item_id"],
  },
  {
    name: "source 51 文字",
    payload: { ...dinner(recipe()), source: "s".repeat(51) },
    errorPaths: ["source"],
  },
  {
    name: "複数のエラーをまとめて返す",
    payload: {
      source: 1,
      days: [day({ dinner: [recipe({ name: "", servings: "2" })] }, "12/08")],
    },
    errorPaths: [
      "days[0].date",
      "days[0].meals.dinner[0].name",
      "days[0].meals.dinner[0].servings",
      "source",
    ],
  },
];

/** エラー path を比較しやすい形（重複なし・昇順）にする */
export const normalizeErrorPaths = (paths: readonly string[]): string[] =>
  [...new Set(paths)].sort();
