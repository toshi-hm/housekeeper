import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime, spyOn } from "bun:test";
import { I18nextProvider } from "react-i18next";

import { menuFixtureDay } from "@/components/organisms/menu.fixtures";
import * as useItemsModule from "@/hooks/useItems";
import * as useMenusModule from "@/hooks/useMenus";
import i18n from "@/lib/i18n";
import { todayJst } from "@/lib/menuFormat";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";

import { MenuPage, menuSearchSchema } from "./_auth.menu";

const stubToast: ToastContextValue = { toasts: [], toast: () => "toast-id", dismiss: () => {} };

const setup = (initialPath: string) => {
  const rootRoute = createRootRoute({ component: Outlet });
  const menuRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/menu",
    validateSearch: menuSearchSchema,
    component: MenuPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([menuRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={stubToast}>
          <RouterProvider router={router} />
        </ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  const searchDate = () => (router.state.location.search as { date?: string } | undefined)?.date;
  return { ...utils, router, searchDate };
};

const shownDate = (container: HTMLElement) =>
  container.querySelector("time")?.getAttribute("dateTime");

describe("/menu ルート", () => {
  let useMenuDaySpy: ReturnType<typeof spyOn>;
  let spies: ReturnType<typeof spyOn>[];

  beforeEach(() => {
    // 「今日」と同じ日付は URL から外す仕様なので、テストの日付が実行日とかぶらないよう時計を固定する
    setSystemTime(new Date("2026-12-20T03:00:00Z"));
    useMenuDaySpy = spyOn(useMenusModule, "useMenuDay").mockImplementation(
      () =>
        ({
          data: menuFixtureDay,
          isLoading: false,
          isError: false,
          refetch: mock(async () => {}),
        }) as unknown as ReturnType<typeof useMenusModule.useMenuDay>,
    );
    spies = [
      useMenuDaySpy,
      spyOn(useMenusModule, "prefetchMenuDay").mockImplementation(async () => {}),
      spyOn(useItemsModule, "useItems").mockReturnValue({
        data: [],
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
      spyOn(useMenusModule, "useImportMenuPlan").mockReturnValue({
        mutateAsync: mock(async () => ({ days: 0, recipes: 0, linked: 0 })),
        isPending: false,
      } as unknown as ReturnType<typeof useMenusModule.useImportMenuPlan>),
    ];
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
    setSystemTime();
  });

  it("menuSearchSchema: 正しい日付は通し、省略・不正な値は undefined（今日）", () => {
    expect(menuSearchSchema.parse({ date: "2026-12-10" })).toEqual({ date: "2026-12-10" });
    expect(menuSearchSchema.parse({})).toEqual({ date: undefined });
    expect(menuSearchSchema.parse({ date: "2026-02-30" })).toEqual({ date: undefined });
    expect(menuSearchSchema.parse({ date: 20261210 })).toEqual({ date: undefined });
  });

  it("?date= の日の献立を表示する", async () => {
    const { container, findByRole } = setup("/menu?date=2026-12-10");
    await findByRole("heading", { level: 1, name: i18n.t("menu:title") });
    expect(shownDate(container)).toBe("2026-12-10");
    expect(useMenuDaySpy).toHaveBeenCalledWith("2026-12-10");
  });

  it("date 省略・不正な値なら今日（JST）を表示する", async () => {
    const today = todayJst();
    const first = setup("/menu");
    await first.findByRole("heading", { level: 1 });
    expect(shownDate(first.container)).toBe(today);
    first.unmount();

    const second = setup("/menu?date=not-a-date");
    await second.findByRole("heading", { level: 1 });
    expect(shownDate(second.container)).toBe(today);
  });

  it("今日は JST で決まる（UTC ではまだ前日の時刻でも翌日を表示する）", async () => {
    setSystemTime(new Date("2026-12-08T15:30:00Z"));
    const { container, findByRole } = setup("/menu");
    await findByRole("heading", { level: 1 });
    expect(shownDate(container)).toBe("2026-12-09");
  });

  it("開いたまま日付をまたぐと、タブ復帰時に新しい今日を表示する (#1335)", async () => {
    setSystemTime(new Date("2026-12-20T14:00:00Z")); // JST 12/20 23:00
    const { container, findByRole } = setup("/menu");
    await findByRole("heading", { level: 1 });
    expect(shownDate(container)).toBe("2026-12-20");

    setSystemTime(new Date("2026-12-21T00:00:00Z")); // JST 12/21 09:00
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(shownDate(container)).toBe("2026-12-21"));
    expect(useMenuDaySpy).toHaveBeenCalledWith("2026-12-21");
  });

  it("< > ボタンで URL の date が前日・翌日になる", async () => {
    const { getByRole, findByRole, searchDate, container } = setup("/menu?date=2026-12-10");
    await findByRole("heading", { level: 1 });
    await act(async () => {
      fireEvent.click(getByRole("button", { name: i18n.t("menu:nextDay") }));
    });
    await waitFor(() => expect(searchDate()).toBe("2026-12-11"));
    expect(shownDate(container)).toBe("2026-12-11");
    await act(async () => {
      fireEvent.click(getByRole("button", { name: i18n.t("menu:prevDay") }));
    });
    await act(async () => {
      fireEvent.click(getByRole("button", { name: i18n.t("menu:prevDay") }));
    });
    await waitFor(() => expect(searchDate()).toBe("2026-12-09"));
  });

  it("横スワイプで日付を切り替える（左 = 翌日、右 = 前日）", async () => {
    const { findByRole, searchDate, container } = setup("/menu?date=2026-12-10");
    await findByRole("heading", { level: 1 });
    const swipeArea = container.querySelector("time")?.closest(".space-y-4") as Element;
    const swipe = async (dx: number) => {
      await act(async () => {
        fireEvent.touchStart(swipeArea, { touches: [{ clientX: 200, clientY: 300 }] });
        fireEvent.touchEnd(swipeArea, {
          touches: [],
          changedTouches: [{ clientX: 200 + dx, clientY: 305 }],
        });
      });
    };
    await swipe(-120);
    await waitFor(() => expect(searchDate()).toBe("2026-12-11"));
    await swipe(120);
    await swipe(120);
    await waitFor(() => expect(searchDate()).toBe("2026-12-09"));
  });

  it("「今日」ボタンで date を外して今日に戻る", async () => {
    const { getByRole, findByRole, searchDate, container } = setup("/menu?date=2000-01-01");
    await findByRole("heading", { level: 1 });
    await act(async () => {
      fireEvent.click(getByRole("button", { name: i18n.t("menu:goToToday") }));
    });
    await waitFor(() => expect(searchDate()).toBeUndefined());
    expect(shownDate(container)).toBe(todayJst());
  });

  it("「取り込み」で JSON 取り込みダイアログを開く", async () => {
    const { getByRole, findByRole } = setup("/menu?date=2026-12-10");
    await findByRole("heading", { level: 1 });
    fireEvent.click(getByRole("button", { name: i18n.t("menu:import") }));
    expect(await findByRole("dialog", { name: i18n.t("menu:importTitle") })).toBeDefined();
  });
});
