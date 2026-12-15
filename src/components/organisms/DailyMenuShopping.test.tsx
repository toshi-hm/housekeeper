import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useMenusModule from "@/hooks/useMenus";
import * as useRecipesModule from "@/hooks/useRecipes";
import * as useShoppingListModule from "@/hooks/useShoppingList";
import { formatMenuDate } from "@/lib/menuFormat";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { MenuRecipe } from "@/types/menu";
import type { RecipeFefoLot } from "@/types/recipe";
import type { ShoppingItem } from "@/types/shopping";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { DailyMenuShopping } from "./DailyMenuShopping";
import {
  ingredientWithItem,
  MENU_FIXTURE_DATE,
  menuFixtureItems,
  oyakodonRecipe,
  salmonRecipe,
} from "./menu.fixtures";

let toastMock: ReturnType<typeof mock>;
let plannedShoppingItems: ShoppingItem[] = [];
let shoppingLoaded = true;
let fefoLots: Record<string, RecipeFefoLot | undefined> = {};

const Wrapper = ({ children }: { children: ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const toastValue: ToastContextValue = {
    toasts: [],
    toast: toastMock as unknown as ToastContextValue["toast"],
    dismiss: () => {},
  };
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={toastValue}>{children}</ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );
};

// 鮭の塩焼き（夜）と同じ鮭を使う朝ごはん。鮭は在庫 3 切れ、2 + 2 = 4 切れ必要で日単位では不足
const salmonBreakfast: MenuRecipe = {
  ...salmonRecipe,
  id: "recipe-salmon-breakfast",
  meal_slot: "breakfast",
  name: "鮭おにぎり",
  ingredients: [{ ...ingredientWithItem, id: "ing-salmon-breakfast" }],
};

const dateLabel = () => formatMenuDate(MENU_FIXTURE_DATE, i18n.language);
const buttonName = () => i18n.t("menu:addDayToShopping");

describe("DailyMenuShopping", () => {
  let addShoppingMutateAsync: ReturnType<typeof mock>;
  let spies: ReturnType<typeof spyOn>[];

  beforeEach(() => {
    toastMock = mock(() => "toast-id");
    plannedShoppingItems = [];
    shoppingLoaded = true;
    fefoLots = {};
    addShoppingMutateAsync = mock(async () => ({ added: 2, failed: 0 }));
    spies = [
      spyOn(useMenusModule, "useAddMenuShoppingItems").mockReturnValue({
        mutateAsync: addShoppingMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useMenusModule.useAddMenuShoppingItems>),
      spyOn(useRecipesModule, "fetchFefoLotByItemId").mockImplementation(async () => fefoLots),
      spyOn(useShoppingListModule, "useShoppingList").mockImplementation(
        () =>
          ({
            data: shoppingLoaded ? plannedShoppingItems : undefined,
            isSuccess: shoppingLoaded,
          }) as unknown as ReturnType<typeof useShoppingListModule.useShoppingList>,
      ),
    ];
  });

  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
  });

  const renderView = (recipes: MenuRecipe[], itemsLoaded = true) =>
    render(
      <DailyMenuShopping
        date={MENU_FIXTURE_DATE}
        recipes={recipes}
        items={menuFixtureItems}
        itemsLoaded={itemsLoaded}
      />,
      { wrapper: Wrapper },
    );

  it("日単位で合算した不足と未紐づけの食材を候補にし、選んだものを日付メモ付きで追加する", async () => {
    const { findByRole, getByRole, getByText, baseElement } = renderView([
      salmonBreakfast,
      salmonRecipe,
    ]);
    fireEvent.click(await findByRole("button", { name: buttonName() }));

    expect(
      getByRole("dialog", {
        name: i18n.t("menu:shoppingDaySheetTitle", { date: dateLabel() }),
      }),
    ).toBeDefined();
    // 鮭は朝・夜の両方で使うのでレシピ名が並ぶ
    expect(getByText(/鮭おにぎり.*鮭の塩焼き/)).toBeDefined();
    expect((getByRole("checkbox", { name: /^鮭 / }) as HTMLInputElement).checked).toBe(true);
    // 塩（未紐づけ）は既定で選ばない
    expect((getByRole("checkbox", { name: /^塩 / }) as HTMLInputElement).checked).toBe(false);
    await expectNoA11yViolations(baseElement);

    fireEvent.click(getByRole("checkbox", { name: /^塩 / }));
    fireEvent.click(
      getByRole("button", { name: i18n.t("menu:shoppingSheetSubmit", { count: 2 }) }),
    );

    await waitFor(() => expect(addShoppingMutateAsync).toHaveBeenCalledTimes(1));
    expect(addShoppingMutateAsync).toHaveBeenCalledWith({
      items: [
        { name: "鮭", linkedItemId: "item-salmon" },
        { name: "塩", linkedItemId: null },
      ],
      note: i18n.t("menu:shoppingNoteDay", { date: dateLabel() }),
    });
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:shoppingAddSuccess", { count: 2 }),
        "success",
      ),
    );
    await waitFor(() => expect(() => getByRole("dialog")).toThrow());
  });

  it("一部失敗したらシートを開いたまま warning を出す", async () => {
    addShoppingMutateAsync.mockImplementation(async () => ({ added: 0, failed: 1 }));
    const { findByRole, getByRole } = renderView([salmonBreakfast, salmonRecipe]);
    fireEvent.click(await findByRole("button", { name: buttonName() }));
    fireEvent.click(
      getByRole("button", { name: i18n.t("menu:shoppingSheetSubmit", { count: 1 }) }),
    );
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:shoppingAddFailed", { count: 1 }),
        "warning",
      ),
    );
    expect(getByRole("dialog")).toBeDefined();
  });

  it("候補が 0 件ならボタンを出さない（作った記録のあるレシピだけ・在庫が足りる）", async () => {
    const onlyCooked = renderView([oyakodonRecipe]);
    expect(onlyCooked.queryByRole("button", { name: buttonName() })).toBeNull();
    onlyCooked.unmount();

    const enough = renderView([{ ...salmonRecipe, ingredients: [ingredientWithItem] }]);
    // FEFO ロットの取得を待ってもボタンは出ない
    await waitFor(() => expect(useRecipesModule.fetchFefoLotByItemId).toHaveBeenCalled());
    expect(enough.queryByRole("button", { name: buttonName() })).toBeNull();
  });

  it("FEFO ロットの取得に失敗しても集計在庫で判定してボタンを出す", async () => {
    (
      useRecipesModule.fetchFefoLotByItemId as unknown as ReturnType<typeof mock>
    ).mockImplementation(async () => {
      throw new Error("network");
    });
    const { findByRole } = renderView([salmonBreakfast, salmonRecipe]);
    expect(await findByRole("button", { name: buttonName() })).toBeDefined();
  });

  it("在庫一覧・買い物リストの取得前はボタンを出さない", () => {
    const itemsNotLoaded = renderView([salmonBreakfast, salmonRecipe], false);
    expect(itemsNotLoaded.queryByRole("button", { name: buttonName() })).toBeNull();
    itemsNotLoaded.unmount();

    shoppingLoaded = false;
    const shoppingNotLoaded = renderView([salmonBreakfast, salmonRecipe]);
    expect(shoppingNotLoaded.queryByRole("button", { name: buttonName() })).toBeNull();
  });

  it("開いたまま候補が 0 件になったら閉じ、候補が戻っても勝手に開かない (#1360)", async () => {
    const props = { date: MENU_FIXTURE_DATE, items: menuFixtureItems, itemsLoaded: true };
    const { findByRole, getByRole, queryByRole, rerender } = render(
      <DailyMenuShopping {...props} recipes={[salmonBreakfast, salmonRecipe]} />,
      { wrapper: Wrapper },
    );
    fireEvent.click(await findByRole("button", { name: buttonName() }));
    expect(getByRole("dialog")).toBeDefined();

    // 別の世帯メンバーが作った記録を付け、候補が無くなる
    rerender(<DailyMenuShopping {...props} recipes={[oyakodonRecipe]} />);
    expect(queryByRole("dialog")).toBeNull();

    // 取り消しで候補が戻っても、ボタンだけ出てシートは開かない
    rerender(<DailyMenuShopping {...props} recipes={[salmonBreakfast, salmonRecipe]} />);
    expect(await findByRole("button", { name: buttonName() })).toBeDefined();
    expect(queryByRole("dialog")).toBeNull();
  });
});
