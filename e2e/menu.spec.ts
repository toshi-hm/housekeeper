import { expect, test } from "@playwright/test";

import { installSupabaseMock, loginAsFakeUser } from "./fixtures/supabaseMock";

/**
 * 献立タブ（/menu）の表示・日付切替・JSON 取り込み・「作った」と取り消し・不足食材の買い物リスト追加 (#1355)。
 * 日付は JST の「今日」に依存しないよう、`?date=` で固定する。
 *
 * See e2e/README.md for the Supabase mocking strategy this depends on.
 */
const DAY = "2026-12-09";
const NEXT_DAY = "2026-12-10";

type MockStore = Awaited<ReturnType<typeof installSupabaseMock>>;

/** 卵 3 個（ロット 1 件）と、卵を `consumeAmount` 個使う朝食「Omelet」を入れる */
const seedOmelet = (store: MockStore, consumeAmount: number) => {
  const now = new Date().toISOString();
  store.items.push({
    id: "item-egg",
    user_id: "00000000-0000-4000-8000-000000000001",
    name: "E2E Menu Egg",
    units: 3,
    content_amount: 1,
    content_unit: "pcs",
    opened_remaining: null,
    category_id: null,
    deleted_at: null,
    deletion_reason: null,
    expiry_date: null,
    created_at: now,
    updated_at: now,
  });
  store.item_lots.push({
    id: "lot-egg",
    user_id: "00000000-0000-4000-8000-000000000001",
    item_id: "item-egg",
    units: 3,
    opened_remaining: null,
    opened_at: null,
    unit_price: null,
    purchase_date: null,
    expiry_date: null,
    store_name: null,
    created_at: now,
    updated_at: now,
  });
  store.menu_recipes!.push({
    id: "recipe-omelet",
    planned_date: DAY,
    meal_slot: "breakfast",
    position: 0,
    name: "Omelet",
    description: null,
    servings: 1,
    steps: [],
    source: null,
    cooked_at: null,
    image_path: null,
    created_at: now,
  });
  store.menu_recipe_ingredients!.push({
    id: "ingredient-egg",
    recipe_id: "recipe-omelet",
    position: 0,
    name: "Egg",
    quantity: 2,
    unit: "pcs",
    item_id: "item-egg",
    consume_amount: consumeAmount,
  });
};

test.describe("献立タブ", () => {
  test("その日の献立を枠ごとに表示し、前日・翌日に切り替えられる", async ({ page }) => {
    const store = await installSupabaseMock(page);
    store.menu_recipes!.push({
      id: "recipe-salmon",
      planned_date: DAY,
      meal_slot: "dinner",
      position: 0,
      name: "Grilled salmon",
      description: null,
      servings: 2,
      steps: ["Grill the salmon"],
      source: "E2E agent",
      cooked_at: null,
      image_path: null,
      created_at: "2026-12-08T00:00:00Z",
    });
    store.menu_recipe_ingredients!.push({
      id: "ingredient-salmon",
      recipe_id: "recipe-salmon",
      position: 0,
      name: "Salmon",
      quantity: 2,
      unit: "fillets",
      item_id: null,
      consume_amount: null,
    });
    await loginAsFakeUser(page);

    await page.goto(`/menu?date=${DAY}`);
    await expect(page.getByText("Grilled salmon", { exact: true })).toBeVisible();

    // 翌日は献立が無い
    await page.getByRole("button", { name: "Next day" }).click();
    await expect(page).toHaveURL(new RegExp(`date=${NEXT_DAY}`));
    await expect(page.getByText("No menu for this day yet.", { exact: false })).toBeVisible();
    await expect(page.getByText("Grilled salmon", { exact: true })).toHaveCount(0);

    // 前日に戻ると元の献立が出る
    await page.getByRole("button", { name: "Previous day" }).click();
    await expect(page).toHaveURL(new RegExp(`date=${DAY}`));
    await expect(page.getByText("Grilled salmon", { exact: true })).toBeVisible();
  });

  test("JSON を取り込むと、取り込んだ日へ移動して表示する", async ({ page }) => {
    await installSupabaseMock(page);
    await loginAsFakeUser(page);
    await page.goto(`/menu?date=${DAY}`);
    await expect(page.getByText("No menu for this day yet.", { exact: false })).toBeVisible();

    await page.getByRole("button", { name: "Import", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Import menu" });
    await dialog.getByLabel("Menu JSON").fill(
      JSON.stringify({
        days: [
          {
            date: NEXT_DAY,
            meals: {
              breakfast: [
                {
                  name: "Miso soup",
                  ingredients: [{ name: "Tofu", quantity: 1, unit: "block" }],
                  steps: ["Boil"],
                },
              ],
            },
          },
        ],
        source: "E2E agent",
      }),
    );
    await dialog.getByRole("button", { name: "Check" }).click();
    await dialog.getByRole("button", { name: "Import", exact: true }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`date=${NEXT_DAY}`));
    await expect(page.getByText("Miso soup", { exact: true })).toBeVisible();
  });

  test("「作った」で在庫を減らし、toast の「元に戻す」で戻せる", async ({ page }) => {
    const store = await installSupabaseMock(page);
    seedOmelet(store, 2);
    await loginAsFakeUser(page);
    await page.goto(`/menu?date=${DAY}`);

    await page.getByRole("button", { name: "Show details of Omelet" }).click();
    await page.getByRole("button", { name: "Cooked it" }).click();
    await expect(page.getByText("Marked as cooked")).toBeVisible();
    await expect.poll(() => store.item_lots.find((lot) => lot.id === "lot-egg")?.units).toBe(1);
    await expect
      .poll(() => store.menu_recipes!.find((r) => r.id === "recipe-omelet")?.cooked_at)
      .not.toBeNull();

    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => store.item_lots.find((lot) => lot.id === "lot-egg")?.units).toBe(3);
    await expect
      .poll(() => store.menu_recipes!.find((r) => r.id === "recipe-omelet")?.cooked_at)
      .toBeNull();
  });

  test("不足の食材を買い物リストへ追加すると、買い物リストに出る", async ({ page }) => {
    const store = await installSupabaseMock(page);
    // 卵は 3 個、5 個使うので不足
    seedOmelet(store, 5);
    await loginAsFakeUser(page);
    await page.goto(`/menu?date=${DAY}`);

    await page.getByRole("button", { name: "Show details of Omelet" }).click();
    await page.getByRole("button", { name: "Add missing to shopping list" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("checkbox", { name: /E2E Menu Egg/ })).toBeChecked();
    await sheet.getByRole("button", { name: "Add 1 item" }).click();
    await expect(page.getByText("Added 1 item to the shopping list")).toBeVisible();

    await page.goto("/shopping");
    await expect(page.getByText("E2E Menu Egg")).toBeVisible();
  });
});
