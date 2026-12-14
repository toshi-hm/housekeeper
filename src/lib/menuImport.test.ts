import { describe, expect, it } from "bun:test";

import {
  menuImportDates,
  type MenuImportExistingRecipe,
  menuImportSlotKey,
  summarizeMenuImportReplacements,
} from "./menuImport";

const existing = (
  planned_date: string,
  meal_slot: string,
  overrides: Partial<MenuImportExistingRecipe> = {},
): MenuImportExistingRecipe => ({
  planned_date,
  meal_slot,
  cooked_at: null,
  image_path: null,
  ...overrides,
});

describe("menuImportSlotKey", () => {
  it("日付と枠をつなげる", () => {
    expect(menuImportSlotKey("2026-12-10", "dinner")).toBe("2026-12-10:dinner");
  });
});

describe("menuImportDates", () => {
  it("取り込む日付を昇順で返す", () => {
    expect(
      menuImportDates({
        days: [
          { date: "2026-12-10", meals: {} },
          { date: "2026-12-09", meals: {} },
        ],
      }),
    ).toEqual(["2026-12-09", "2026-12-10"]);
  });
});

describe("summarizeMenuImportReplacements", () => {
  const payload = {
    days: [
      { date: "2026-12-10", meals: { breakfast: [], dinner: [{ name: "鮭の塩焼き" }] } },
      { date: "2026-12-09", meals: { lunch: [{ name: "親子丼" }] } },
    ],
  };

  it("書いた枠の既存レシピを、作った記録・写真の有無とあわせて数える", () => {
    const result = summarizeMenuImportReplacements(payload, [
      existing("2026-12-10", "dinner", { cooked_at: "2026-12-10T10:00:00Z" }),
      existing("2026-12-10", "dinner", { image_path: "hh/r/1.webp" }),
      existing("2026-12-10", "breakfast"),
      existing("2026-12-09", "lunch", {
        cooked_at: "2026-12-09T03:00:00Z",
        image_path: "hh/r/2.webp",
      }),
    ]);
    expect(result.bySlot[menuImportSlotKey("2026-12-10", "dinner")]).toEqual({
      recipes: 2,
      cooked: 1,
      withImage: 1,
    });
    // [] で空にする枠も置き換え（削除）の対象
    expect(result.bySlot[menuImportSlotKey("2026-12-10", "breakfast")]).toEqual({
      recipes: 1,
      cooked: 0,
      withImage: 0,
    });
    expect(result.total).toEqual({ recipes: 4, cooked: 2, withImage: 2 });
  });

  it("書いていない枠・ほかの日のレシピは数えない", () => {
    const result = summarizeMenuImportReplacements(payload, [
      existing("2026-12-10", "lunch"),
      existing("2026-12-09", "dinner"),
      existing("2026-12-11", "dinner"),
    ]);
    expect(result.bySlot).toEqual({});
    expect(result.total).toEqual({ recipes: 0, cooked: 0, withImage: 0 });
  });

  it("既存レシピが無ければ 0 件", () => {
    expect(summarizeMenuImportReplacements(payload, []).total.recipes).toBe(0);
  });
});
