import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useMenusModule from "@/hooks/useMenus";
import * as useRecipesModule from "@/hooks/useRecipes";
import * as useShoppingListModule from "@/hooks/useShoppingList";
import { formatMenuDate } from "@/lib/menuFormat";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { MenuRecipe } from "@/types/menu";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import {
  ingredientWithItem,
  menuFixtureItems,
  oyakodonRecipe,
  salmonRecipe,
} from "./menu.fixtures";
import { WeeklyMenuShopping } from "./WeeklyMenuShopping";

const START = "2026-12-15";
const END = "2026-12-21";

let toastMock: ReturnType<typeof mock>;
let rangeRecipes: MenuRecipe[] | undefined;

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

// 鮭は在庫 3 切れ。12/15 と 12/18 にそれぞれ 2 切れ使うので、各日では足りるが 7 日分では不足
const salmonDay1: MenuRecipe = {
  ...salmonRecipe,
  id: "recipe-salmon-day1",
  planned_date: START,
  ingredients: [{ ...ingredientWithItem, id: "ing-salmon-day1" }],
};
const salmonDay4: MenuRecipe = {
  ...salmonRecipe,
  id: "recipe-salmon-day4",
  planned_date: "2026-12-18",
  name: "鮭おにぎり",
  ingredients: [{ ...ingredientWithItem, id: "ing-salmon-day4" }],
};

const label = (dateKey: string) => formatMenuDate(dateKey, i18n.language);
const range = () => ({ from: label(START), to: label(END) });
const buttonName = () => i18n.t("menu:addWeekToShopping", { count: 7 });

describe("WeeklyMenuShopping (#1350)", () => {
  let addShoppingMutateAsync: ReturnType<typeof mock>;
  let useMenuRangeSpy: ReturnType<typeof spyOn>;
  let spies: ReturnType<typeof spyOn>[];

  beforeEach(() => {
    toastMock = mock(() => "toast-id");
    rangeRecipes = [salmonDay1, oyakodonRecipe, salmonDay4];
    addShoppingMutateAsync = mock(async () => ({ added: 1, failed: 0 }));
    useMenuRangeSpy = spyOn(useMenusModule, "useMenuRange").mockImplementation(
      () => ({ data: rangeRecipes }) as unknown as ReturnType<typeof useMenusModule.useMenuRange>,
    );
    spies = [
      useMenuRangeSpy,
      spyOn(useMenusModule, "useAddMenuShoppingItems").mockReturnValue({
        mutateAsync: addShoppingMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useMenusModule.useAddMenuShoppingItems>),
      spyOn(useRecipesModule, "fetchFefoLotByItemId").mockImplementation(async () => ({})),
      spyOn(useShoppingListModule, "useShoppingList").mockReturnValue({
        data: [],
        isSuccess: true,
      } as unknown as ReturnType<typeof useShoppingListModule.useShoppingList>),
    ];
  });

  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
  });

  const renderView = () =>
    render(<WeeklyMenuShopping startDate={START} items={menuFixtureItems} itemsLoaded />, {
      wrapper: Wrapper,
    });

  it("initializes seven days of shortages as packs and submits the adjusted quantity", async () => {
    const user = userEvent.setup();
    rangeRecipes = Array.from({ length: 7 }, (_, day) =>
      (["breakfast", "lunch", "dinner"] as const).map((slot) => ({
        ...salmonRecipe,
        id: `${day}-${slot}`,
        name: slot,
        planned_date: `2026-12-${15 + day}`,
        meal_slot: slot,
        ingredients: [{ ...ingredientWithItem, id: `ing-${day}-${slot}`, consume_amount: 2 }],
      })),
    ).flat();
    const { findByRole, getByRole } = render(
      <WeeklyMenuShopping
        startDate={START}
        items={menuFixtureItems.map((item) => ({
          ...item,
          units: 1,
          content_amount: 10,
          opened_remaining: 4,
        }))}
        itemsLoaded
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(await findByRole("button", { name: buttonName() }));
    const quantity = getByRole("spinbutton") as HTMLInputElement;
    expect(quantity.value).toBe("4");
    await user.clear(quantity);
    await user.type(quantity, "5");
    await user.click(
      getByRole("button", { name: i18n.t("menu:shoppingSheetSubmit", { count: 1 }) }),
    );
    await waitFor(() =>
      expect(addShoppingMutateAsync).toHaveBeenCalledWith({
        items: [{ name: "鮭", linkedItemId: "item-salmon", desiredUnits: 5 }],
        note: i18n.t("menu:shoppingNoteWeek", range()),
      }),
    );
  });

  it("今日から 7 日分を取得し、日をまたいで合算した不足を日付付きのレシピ名で示して追加する", async () => {
    const { findByRole, getByRole, getByText, baseElement } = renderView();
    expect(useMenuRangeSpy).toHaveBeenCalledWith(START, END);

    fireEvent.click(await findByRole("button", { name: buttonName() }));
    expect(
      getByRole("dialog", { name: i18n.t("menu:shoppingWeekSheetTitle", range()) }),
    ).toBeDefined();
    const firstRecipe = `${label(START)} 鮭の塩焼き`;
    const nextRecipe = `${label("2026-12-18")} 鮭おにぎり`;
    expect(
      getByText(
        (text) =>
          text.includes(firstRecipe) && text.indexOf(nextRecipe) > text.indexOf(firstRecipe),
      ),
    ).toBeDefined();
    expect((getByRole("checkbox", { name: /^鮭 / }) as HTMLInputElement).checked).toBe(true);
    await expectNoA11yViolations(baseElement);

    fireEvent.click(
      getByRole("button", { name: i18n.t("menu:shoppingSheetSubmit", { count: 1 }) }),
    );
    await waitFor(() => expect(addShoppingMutateAsync).toHaveBeenCalledTimes(1));
    expect(addShoppingMutateAsync).toHaveBeenCalledWith({
      items: [{ name: "鮭", linkedItemId: "item-salmon", desiredUnits: 1 }],
      note: i18n.t("menu:shoppingNoteWeek", range()),
    });
  });

  it("候補が 0 件ならボタンを出さない（作った記録のあるレシピだけ）", () => {
    rangeRecipes = [oyakodonRecipe];
    const { queryByRole } = renderView();
    expect(queryByRole("button", { name: buttonName() })).toBeNull();
  });

  it("献立の取得前・期間に献立が無いときは何も表示しない", () => {
    rangeRecipes = undefined;
    const loading = renderView();
    expect(loading.container.innerHTML).toBe("");
    loading.unmount();

    rangeRecipes = [];
    const empty = renderView();
    expect(empty.container.innerHTML).toBe("");
  });
});
