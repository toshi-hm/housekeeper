import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useItemsModule from "@/hooks/useItems";
import * as useMenusModule from "@/hooks/useMenus";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { MenuDay } from "@/types/menu";

import i18n from "../../lib/i18n";
import { DailyMenuView } from "./DailyMenuView";
import { emptyMenuDay, MENU_FIXTURE_DATE, menuFixtureDay, menuFixtureItems } from "./menu.fixtures";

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

  beforeEach(() => {
    menuDayState = { data: menuFixtureDay };
    refetch = mock(async () => {});
    prefetch = mock(async () => {});
    spies = [
      spyOn(useMenusModule, "useMenuDay").mockImplementation(
        () =>
          ({
            data: menuDayState.data,
            isLoading: menuDayState.isLoading ?? false,
            isError: menuDayState.isError ?? false,
            refetch,
          }) as unknown as ReturnType<typeof useMenusModule.useMenuDay>,
      ),
      spyOn(useMenusModule, "prefetchMenuDay").mockImplementation(
        prefetch as unknown as typeof useMenusModule.prefetchMenuDay,
      ),
      spyOn(useItemsModule, "useItems").mockReturnValue({
        data: menuFixtureItems,
      } as unknown as ReturnType<typeof useItemsModule.useItems>),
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
    fireEvent.click(getByRole("button", { name: i18n.t("menu:expand", { name: "鮭の塩焼き" }) }));
    fireEvent.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "鮭" }) }));
    swipe(getByRole("textbox", { name: i18n.t("menu:quantity") }), -120, 0);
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
