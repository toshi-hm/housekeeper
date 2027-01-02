import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useItemsModule from "@/hooks/useItems";
import * as useMenusModule from "@/hooks/useMenus";
import * as useRecipesModule from "@/hooks/useRecipes";
import * as useShoppingListModule from "@/hooks/useShoppingList";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import { MEAL_SLOTS, type MenuDay, type MenuRecipe } from "@/types/menu";

import i18n from "../../lib/i18n";
import { DailyMenuView } from "./DailyMenuView";
import {
  emptyMenuDay,
  MENU_FIXTURE_DATE,
  menuFixtureDay,
  menuFixtureItems,
  salmonItem,
} from "./menu.fixtures";

const stubToast: ToastContextValue = { toasts: [], toast: () => "toast-id", dismiss: () => {} };

const Wrapper = ({ children }: { children: ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={stubToast}>{children}</ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );
};

interface MenuDayState {
  data?: MenuDay;
  isLoading?: boolean;
  isError?: boolean;
}

const swipe = (el: Element, dx: number, dy: number) => {
  fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 300 }] });
  fireEvent.touchEnd(el, {
    touches: [],
    changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }],
  });
};

describe("DailyMenuView", () => {
  let menuDayState: MenuDayState;
  let refetch: ReturnType<typeof mock>;
  let prefetch: ReturnType<typeof mock>;
  let spies: ReturnType<typeof spyOn>[];
  let itemsState: typeof menuFixtureItems;
  let rangeRecipes: MenuRecipe[];

  beforeEach(() => {
    menuDayState = { data: menuFixtureDay };
    itemsState = menuFixtureItems;
    rangeRecipes = [];
    refetch = mock(async () => {});
    prefetch = mock(async () => {});
    spies = [
      spyOn(useMenusModule, "useMenuDay").mockImplementation(
        () =>
          ({
            data: menuDayState.data,
            isLoading: menuDayState.isLoading ?? false,
            isError: menuDayState.isError ?? false,
            isLoadingError: (menuDayState.isError ?? false) && !menuDayState.data,
            refetch,
          }) as unknown as ReturnType<typeof useMenusModule.useMenuDay>,
      ),
      // 今日から 7 日分（#1350）の取得も Supabase に接続しない
      spyOn(useMenusModule, "useMenuRange").mockImplementation(
        () => ({ data: rangeRecipes }) as unknown as ReturnType<typeof useMenusModule.useMenuRange>,
      ),
      spyOn(useMenusModule, "prefetchMenuDay").mockImplementation(
        prefetch as unknown as typeof useMenusModule.prefetchMenuDay,
      ),
      spyOn(useItemsModule, "useItems").mockImplementation(
        () =>
          ({
            data: itemsState,
            isSuccess: true,
          }) as unknown as ReturnType<typeof useItemsModule.useItems>,
      ),
      // 1 日分の買い物候補（#1347）の取得は Supabase に接続しない
      spyOn(useShoppingListModule, "useShoppingList").mockReturnValue({
        data: [],
        isSuccess: true,
      } as unknown as ReturnType<typeof useShoppingListModule.useShoppingList>),
      spyOn(useRecipesModule, "fetchFefoLotByItemId").mockImplementation(async () => ({})),
      spyOn(useMenusModule, "useAddMenuShoppingItems").mockReturnValue({
        mutateAsync: mock(async () => ({ added: 0, failed: 0 })),
        isPending: false,
      } as unknown as ReturnType<typeof useMenusModule.useAddMenuShoppingItems>),
      spyOn(useMenusModule, "useCookMenuRecipe").mockReturnValue({
        mutateAsync: mock(async () => {}),
      } as unknown as ReturnType<typeof useMenusModule.useCookMenuRecipe>),
      spyOn(useMenusModule, "useDeleteMenuRecipe").mockReturnValue({
        mutateAsync: mock(async () => {}),
      } as unknown as ReturnType<typeof useMenusModule.useDeleteMenuRecipe>),
      spyOn(useMenusModule, "useUpdateMenuIngredient").mockReturnValue({
        mutateAsync: mock(async () => {}),
      } as unknown as ReturnType<typeof useMenusModule.useUpdateMenuIngredient>),
    ];
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
  });

  const renderView = (onDateChange = mock<(date: string) => void>(() => {})) => ({
    onDateChange,
    ...render(
      <DailyMenuView
        date={MENU_FIXTURE_DATE}
        today={MENU_FIXTURE_DATE}
        onDateChange={onDateChange}
      />,
      { wrapper: Wrapper },
    ),
  });

  it("3 枠を見出し付きで並べ、空の枠は「登録なし」", () => {
    const { getByRole, getByText, getAllByText } = renderView();
    expect(getByRole("region", { name: i18n.t("menu:slotBreakfast") })).toBeDefined();
    expect(getByRole("region", { name: i18n.t("menu:slotLunch") })).toBeDefined();
    expect(getByRole("region", { name: i18n.t("menu:slotDinner") })).toBeDefined();
    expect(getAllByText(i18n.t("menu:slotEmpty"))).toHaveLength(1);
    expect(getByText("鮭の塩焼き")).toBeDefined();
    expect(getByText("親子丼")).toBeDefined();
  });

  it("調理済みのカードも表示ラベルと操作をアクセシブルネームに含める", () => {
    const { getByRole } = renderView();
    const visibleName = `親子丼 ${i18n.t("menu:cooked")} Muse`;
    const expandName = `${visibleName} ${i18n.t("menu:expand", { name: "親子丼" })}`;
    const collapseName = `${visibleName} ${i18n.t("menu:collapse", { name: "親子丼" })}`;
    const toggle = getByRole("button", { name: expandName });
    expect(toggle.hasAttribute("aria-label")).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(getByRole("button", { name: collapseName })).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("その日に不足食材の候補があれば、まとめて買い物リストへ追加するボタンを出す (#1347)", async () => {
    // 鮭の在庫を 1 切れにして不足させる（鮭の塩焼きは 2 切れ使う）
    itemsState = menuFixtureItems.map((item) =>
      item.id === salmonItem.id ? { ...item, units: 1 } : item,
    );
    const { findByRole } = renderView();
    expect(await findByRole("button", { name: i18n.t("menu:addDayToShopping") })).toBeDefined();
  });

  it("今日から 7 日分に不足食材の候補があれば、期間でまとめて追加するボタンを出す (#1350)", async () => {
    itemsState = menuFixtureItems.map((item) =>
      item.id === salmonItem.id ? { ...item, units: 1 } : item,
    );
    rangeRecipes = MEAL_SLOTS.flatMap((slot) => menuFixtureDay[slot]);
    const { findByRole } = renderView();
    expect(
      await findByRole("button", { name: i18n.t("menu:addWeekToShopping", { count: 7 }) }),
    ).toBeDefined();
  });

  it("全枠が空ならまとめて追加するボタンを出さない", () => {
    menuDayState = { data: emptyMenuDay };
    const { queryByRole } = renderView();
    expect(queryByRole("button", { name: i18n.t("menu:addDayToShopping") })).toBeNull();
  });

  it("前後の日を先読みする", () => {
    renderView();
    const dates = prefetch.mock.calls.map((call) => (call as unknown[])[1]);
    expect(dates).toContain("2026-12-07");
    expect(dates).toContain("2026-12-09");
  });

  it("全枠が空なら案内文を出す", () => {
    menuDayState = { data: emptyMenuDay };
    const { getByText, getAllByText } = renderView();
    expect(getByText(i18n.t("menu:emptyDay"))).toBeDefined();
    expect(getAllByText(i18n.t("menu:slotEmpty"))).toHaveLength(3);
  });

  it("読み込み中はスケルトン（role=status, aria-busy）", () => {
    menuDayState = { isLoading: true };
    const { getByRole } = renderView();
    const status = getByRole("status", { name: i18n.t("menu:loading") });
    expect(status.getAttribute("aria-busy")).toBe("true");
  });

  it("エラー時は再試行ボタンで refetch", () => {
    menuDayState = { isError: true };
    const { getByRole } = renderView();
    expect(getByRole("alert").textContent).toContain(i18n.t("menu:loadError"));
    fireEvent.click(getByRole("button", { name: i18n.t("common:retry") }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("裏での再取得だけが失敗したときは、読み込み済みの献立を出し続ける", () => {
    menuDayState = { data: menuFixtureDay, isError: true };
    const { queryByRole } = renderView();
    expect(queryByRole("alert")).toBeNull();
  });

  it("< > ボタンで前日・翌日へ", () => {
    const { getByRole, onDateChange } = renderView();
    fireEvent.click(getByRole("button", { name: i18n.t("menu:prevDay") }));
    fireEvent.click(getByRole("button", { name: i18n.t("menu:nextDay") }));
    expect(onDateChange.mock.calls).toEqual([["2026-12-07"], ["2026-12-09"]]);
  });

  it("左スワイプで翌日、右スワイプで前日", () => {
    const { container, onDateChange } = renderView();
    const root = container.firstElementChild as Element;
    swipe(root, -100, 10);
    swipe(root, 100, -5);
    expect(onDateChange.mock.calls).toEqual([["2026-12-09"], ["2026-12-07"]]);
  });

  it("入力欄から始まった横ドラッグ（テキスト選択）では切り替えない", () => {
    const { getByRole, onDateChange } = renderView();
    fireEvent.click(
      getByRole("button", {
        name: (name) =>
          name.startsWith("鮭の塩焼き") &&
          name.includes(i18n.t("menu:expand", { name: "鮭の塩焼き" })),
      }),
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "鮭" }) }));
    swipe(getByRole("textbox", { name: i18n.t("menu:quantity") }), -120, 0);
    expect(onDateChange).not.toHaveBeenCalled();
  });

  it("確認ダイアログの背景（オーバーレイ）で横に払っても切り替えない (#1367)", () => {
    const { getByRole, onDateChange } = renderView();
    fireEvent.click(
      getByRole("button", {
        name: (name) =>
          name.startsWith("鮭の塩焼き") &&
          name.includes(i18n.t("menu:expand", { name: "鮭の塩焼き" })),
      }),
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:delete") }));
    const dialog = getByRole("alertdialog");
    // 背景は role を持たない兄弟要素（ダイアログ本体の外）
    const backdrop = dialog.parentElement?.firstElementChild as Element;
    expect(backdrop).not.toBe(dialog);
    swipe(backdrop, -120, 0);
    swipe(backdrop, 120, 0);
    expect(onDateChange).not.toHaveBeenCalled();
  });

  it("しきい値未満・縦方向が大きい動きでは切り替えない", () => {
    const { container, onDateChange } = renderView();
    const root = container.firstElementChild as Element;
    swipe(root, -50, 0);
    swipe(root, -100, 150);
    expect(onDateChange).not.toHaveBeenCalled();
  });
});
