import { expect, test } from "@playwright/test";

import { installSupabaseMock, loginAsFakeUser } from "./fixtures/supabaseMock";

const USER_ID = "00000000-0000-4000-8000-000000000001";
const ITEM_ID = "10000000-0000-4000-8000-000000000001";
const ITEM_NAME = "Return Test Milk";

test("dashboard search survives in-app back, including edit, consume and tabs", async ({
  page,
}) => {
  const store = await installSupabaseMock(page);
  const categoryId = String(store.categories[0]?.id);
  const locationId = String(store.storage_locations[0]?.id);
  store.items.push({
    id: ITEM_ID,
    user_id: USER_ID,
    name: ITEM_NAME,
    units: 2,
    content_amount: 1000,
    content_unit: "mL",
    opened_remaining: null,
    category_id: categoryId,
    storage_location_id: locationId,
    deleted_at: null,
    expiry_date: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  });
  await loginAsFakeUser(page);
  const search = page.getByPlaceholder("Search by name or barcode");
  await search.fill("Return Test");
  await expect(page).toHaveURL(/q=Return/);
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByLabel("Filter by category").selectOption(categoryId);
  await page.getByLabel("Filter by location").selectOption(locationId);
  await expect(page).toHaveURL(new RegExp("loc=" + locationId));
  await page.getByRole("link", { name: ITEM_NAME }).click();
  await expect(page.getByRole("heading", { name: ITEM_NAME })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(search).toHaveValue("Return Test");
  await expect(page).toHaveURL(new RegExp("cat=" + categoryId));
  await expect(page).toHaveURL(new RegExp("loc=" + locationId));

  await page.getByRole("link", { name: ITEM_NAME }).click();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(/\/edit(?:\?|$)/);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: ITEM_NAME })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(search).toHaveValue("Return Test");
  await expect(page).toHaveURL(new RegExp("cat=" + categoryId));
  await expect(page).toHaveURL(new RegExp("loc=" + locationId));

  await page.getByRole("link", { name: ITEM_NAME }).click();
  await page.getByRole("button", { name: "Use", exact: true }).click();
  await expect(page).toHaveURL(/\/consume(?:\?|$)/);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: ITEM_NAME })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(search).toHaveValue("Return Test");
  await expect(page).toHaveURL(new RegExp("cat=" + categoryId));
  await expect(page).toHaveURL(new RegExp("loc=" + locationId));

  await page.goto("/items/" + ITEM_ID);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(search).toHaveValue("");

  await page.goto("/items/" + ITEM_ID + "?dashboard=invalid");
  await expect(page.getByRole("heading", { name: ITEM_NAME })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(search).toHaveValue("");
});

for (const child of ["edit", "consume"]) {
  test(`missing item ${child} returns to the filtered dashboard`, async ({ page }) => {
    const store = await installSupabaseMock(page);
    const categoryId = String(store.categories[0]?.id);
    const locationId = String(store.storage_locations[0]?.id);
    await loginAsFakeUser(page);
    // Simulate the item disappearing after navigation. PostgREST .single()
    // returns a 406 for zero rows, rather than the mock's generic null object.
    await page.route("**/rest/v1/items?**", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("id") === "eq.10000000-0000-4000-8000-000000000099") {
        await route.fulfill({
          status: 406,
          contentType: "application/json",
          body: JSON.stringify({ code: "PGRST116", message: "Item does not exist" }),
        });
        return;
      }
      await route.fallback();
    });
    const dashboard = encodeURIComponent(
      JSON.stringify({ q: "Return Test", cat: categoryId, loc: locationId }),
    );
    await page.goto(
      "/items/10000000-0000-4000-8000-000000000099/" + child + "?dashboard=" + dashboard,
    );
    await expect(page.getByText("Failed to load the item. Please try again later.")).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByPlaceholder("Search by name or barcode")).toHaveValue("Return Test");
    await expect(page).toHaveURL(new RegExp("loc=" + locationId));
    await expect(page).toHaveURL(new RegExp("cat=" + categoryId));
  });
}

test("2D view survives opening item details and browser back", async ({ page }) => {
  const store = await installSupabaseMock(page);
  const locationId = String(store.storage_locations[0]?.id);
  store.items.push({
    id: ITEM_ID,
    user_id: USER_ID,
    name: ITEM_NAME,
    units: 2,
    content_amount: 1000,
    content_unit: "mL",
    opened_remaining: null,
    storage_location_id: locationId,
    deleted_at: null,
    expiry_date: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  });
  store.floor_plans = [
    {
      id: "floor-plan-1",
      user_id: USER_ID,
      name: "Home plan",
      schema_version: 1,
      document: {
        schemaVersion: 1,
        units: "cm",
        width: 600,
        height: 400,
        gridSize: 10,
        walls: [],
        shapes: [],
      },
      revision: 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ];
  store.floor_plan_storage_location_markers = [];
  store.floor_plan_item_placements = [
    {
      id: "placement-1",
      user_id: USER_ID,
      floor_plan_id: "floor-plan-1",
      item_id: ITEM_ID,
      x: 100,
      y: 100,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ];
  await loginAsFakeUser(page);
  await page.goto("/locations/" + locationId);
  const tab = page.getByRole("tab", { name: "2D floor plan" });
  await tab.click();
  await expect(page).toHaveURL(/view=2d/);
  await page
    .getByRole("list", { name: "Items placed on the floor plan" })
    .getByRole("button", { name: ITEM_NAME, exact: true })
    .click();
  await expect(page.getByRole("heading", { name: ITEM_NAME })).toBeVisible();
  await page.goBack();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/view=2d/);
  await page.reload();
  await expect(tab).toHaveAttribute("aria-selected", "true");
});
