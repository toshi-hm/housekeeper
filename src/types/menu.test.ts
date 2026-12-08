import { describe, expect, test } from "bun:test";

import { formatMenuIssuePath, menuImportPayloadSchema, parseMenuImportJson } from "@/types/menu";

const validPayload = {
  days: [
    {
      date: "2026-12-09",
      meals: {
        breakfast: [],
        dinner: [
          {
            name: "鮭の塩焼き",
            servings: 2,
            ingredients: [
              {
                name: "鮭",
                quantity: 2,
                unit: "切れ",
                item_id: "11111111-1111-1111-1111-111111111111",
              },
            ],
            steps: ["焼く"],
          },
        ],
      },
    },
  ],
  source: "Muse",
};

describe("menuImportPayloadSchema", () => {
  test("spec §3.1 の形式を受け付ける", () => {
    expect(menuImportPayloadSchema.safeParse(validPayload).success).toBe(true);
  });

  test("任意項目の null を許す", () => {
    const parsed = menuImportPayloadSchema.safeParse({
      days: [
        {
          date: "2026-12-09",
          meals: { lunch: [{ name: "x", description: null, servings: null, steps: null }] },
        },
      ],
      source: null,
    });
    expect(parsed.success).toBe(true);
  });

  test("days は 1〜31 件", () => {
    expect(menuImportPayloadSchema.safeParse({ days: [] }).success).toBe(false);
    const days = Array.from({ length: 32 }, (_, i) => ({
      date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
      meals: {},
    }));
    expect(menuImportPayloadSchema.safeParse({ days }).success).toBe(false);
  });

  test("同じ日付の重複はエラー（path 付き）", () => {
    const parsed = menuImportPayloadSchema.safeParse({
      days: [
        { date: "2026-12-09", meals: {} },
        { date: "2026-12-09", meals: {} },
      ],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["days", 1, "date"]);
  });

  test("未知の枠名・不正な日付・空の料理名はエラー", () => {
    expect(
      menuImportPayloadSchema.safeParse({ days: [{ date: "2026-12-09", meals: { snack: [] } }] })
        .success,
    ).toBe(false);
    expect(
      menuImportPayloadSchema.safeParse({ days: [{ date: "2026-02-30", meals: {} }] }).success,
    ).toBe(false);
    expect(
      menuImportPayloadSchema.safeParse({
        days: [{ date: "2026-12-09", meals: { lunch: [{ name: "  " }] } }],
      }).success,
    ).toBe(false);
  });

  test("数量は numeric(12,2) / numeric(6,2) に収まる範囲のみ（0.01 未満は不可）", () => {
    const withIngredient = (ingredient: Record<string, unknown>, servings?: number) =>
      menuImportPayloadSchema.safeParse({
        days: [
          {
            date: "2026-12-09",
            meals: {
              lunch: [{ name: "x", servings, ingredients: [{ name: "y", ...ingredient }] }],
            },
          },
        ],
      }).success;
    expect(withIngredient({ quantity: 0.001 })).toBe(false);
    expect(withIngredient({ quantity: 0.01 })).toBe(true);
    expect(withIngredient({ consume_amount: 9999999999.99 })).toBe(true);
    expect(withIngredient({ consume_amount: 9999999999.996 })).toBe(false);
    expect(withIngredient({}, 9999.99)).toBe(true);
    expect(withIngredient({}, 9999.996)).toBe(false);
  });

  test("数量は正の数のみ", () => {
    expect(
      menuImportPayloadSchema.safeParse({
        days: [
          {
            date: "2026-12-09",
            meals: { lunch: [{ name: "x", ingredients: [{ name: "y", quantity: 0 }] }] },
          },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("formatMenuIssuePath", () => {
  test("配列添字は [n]、キーは . でつなぐ", () => {
    expect(formatMenuIssuePath(["days", 0, "meals", "dinner", 1, "name"])).toBe(
      "days[0].meals.dinner[1].name",
    );
    expect(formatMenuIssuePath([])).toBe("");
  });
});

describe("parseMenuImportJson", () => {
  test("正しい JSON なら data を返す", () => {
    const result = parseMenuImportJson(JSON.stringify(validPayload));
    expect(result.success).toBe(true);
  });

  test("JSON として不正なら path 空の issue", () => {
    const result = parseMenuImportJson("{");
    expect(result.success).toBe(false);
    if (!result.success) expect(result.issues[0]?.path).toBe("");
  });

  test("検証エラーは path と message の一覧", () => {
    const result = parseMenuImportJson(
      JSON.stringify({ days: [{ date: "2026-12-09", meals: { dinner: [{}] } }] }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.issues.map((i) => i.path)).toContain("days[0].meals.dinner[0].name");
    }
  });
});
