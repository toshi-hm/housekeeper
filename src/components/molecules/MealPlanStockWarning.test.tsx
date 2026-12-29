import { fireEvent, render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import type { RecipeShortage } from "@/types/recipe";

import i18n from "../../lib/i18n";
import { MealPlanStockWarning } from "./MealPlanStockWarning";

// 他のテストファイルが言語を切り替えても文言が揺れないよう英語に固定する
let previousLanguage = i18n.language;
beforeAll(async () => {
  previousLanguage = i18n.language;
  await i18n.changeLanguage("en");
});
afterAll(async () => {
  await i18n.changeLanguage(previousLanguage);
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

const shortage = (overrides: Partial<RecipeShortage> = {}): RecipeShortage => ({
  item_id: "i1",
  item_name: "牛乳",
  required: 500,
  available: 200,
  unit: "ml",
  ...overrides,
});

describe("MealPlanStockWarning", () => {
  it("shows a quiet message when nothing is short", () => {
    const { getByText, queryByRole } = render(
      <MealPlanStockWarning shortages={[]} onAddMissingToShoppingList={() => {}} />,
      { wrapper },
    );
    expect(getByText("Stock is sufficient")).toBeTruthy();
    expect(queryByRole("button")).toBeNull();
  });

  it("lists every shortage with required and available amounts", () => {
    const { getByText } = render(
      <MealPlanStockWarning
        shortages={[shortage(), shortage({ item_id: "i2", item_name: "卵", required: 6 })]}
        onAddMissingToShoppingList={() => {}}
      />,
      { wrapper },
    );
    expect(getByText("Not enough stock")).toBeTruthy();
    expect(getByText(/牛乳 — Required: 500ml \/ In stock: 200ml/)).toBeTruthy();
    expect(getByText(/卵 — Required: 6ml/)).toBeTruthy();
  });

  it("calls the callback when adding the missing items", () => {
    const onAdd = mock(() => {});
    const { getByRole } = render(
      <MealPlanStockWarning shortages={[shortage()]} onAddMissingToShoppingList={onAdd} />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: "Add missing items to shopping list" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("disables the button while adding", () => {
    const onAdd = mock(() => {});
    const { getByRole } = render(
      <MealPlanStockWarning shortages={[shortage()]} isAdding onAddMissingToShoppingList={onAdd} />,
      { wrapper },
    );
    const button = getByRole("button", { name: "Add missing items to shopping list" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe("MealPlanStockWarning - 削除済みの材料 (#1549)", () => {
  it("IDではなく削除済みと表示し、それだけなら追加ボタンを出さない", () => {
    const { getByText, queryByRole } = render(
      <MealPlanStockWarning
        shortages={[shortage({ item_name: "", is_deleted: true, unit: "" })]}
        onAddMissingToShoppingList={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(/^Deleted item — /)).toBeTruthy();
    expect(queryByRole("button")).toBeNull();
  });
});
