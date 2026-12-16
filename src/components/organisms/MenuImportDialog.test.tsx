import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useMenusModule from "@/hooks/useMenus";
import type { MenuImportExistingRecipe } from "@/lib/menuImport";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { MenuImportDialog } from "./MenuImportDialog";

let toastMock: ReturnType<typeof mock>;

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

const validJson = JSON.stringify({
  days: [
    {
      date: "2026-12-10",
      meals: { breakfast: [], dinner: [{ name: "鮭の塩焼き" }, { name: "味噌汁" }] },
    },
    { date: "2026-12-09", meals: { lunch: [{ name: "親子丼" }] } },
  ],
  source: "Muse",
});

/** userEvent.type は `{` `[` を特殊キーとして扱うので二重にしてエスケープする */
const typeJson = (user: ReturnType<typeof userEvent.setup>, el: HTMLElement, text: string) =>
  user.type(el, text.replace(/[{[]/g, "$&$&"));

describe("MenuImportDialog", () => {
  let mutateAsync: ReturnType<typeof mock>;
  let spies: ReturnType<typeof spyOn>[];
  let existingSpy: ReturnType<typeof spyOn<typeof useMenusModule, "useMenuImportExistingRecipes">>;
  let existingState: {
    data?: MenuImportExistingRecipe[];
    isPending: boolean;
    isError: boolean;
    isFetching?: boolean;
  };

  beforeEach(() => {
    toastMock = mock(() => "toast-id");
    mutateAsync = mock(async () => ({ days: 2, recipes: 3, linked: 0 }));
    existingState = { data: [], isPending: false, isError: false };
    existingSpy = spyOn(useMenusModule, "useMenuImportExistingRecipes").mockImplementation(
      (dates) =>
        (dates === null
          ? { data: undefined, isPending: true, isError: false }
          : existingState) as unknown as ReturnType<
          typeof useMenusModule.useMenuImportExistingRecipes
        >,
    );
    spies = [
      spyOn(useMenusModule, "useImportMenuPlan").mockReturnValue({
        mutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useMenusModule.useImportMenuPlan>),
      existingSpy,
    ];
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
  });

  it("閉じているときは何も出さない", () => {
    const { container } = render(<MenuImportDialog open={false} onClose={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(container.firstChild).toBeNull();
  });

  it("空のときは「確認する」が押せない", async () => {
    const { getByRole, container } = render(<MenuImportDialog open onClose={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(
      getByRole("button", { name: i18n.t("menu:importValidate") }).hasAttribute("disabled"),
    ).toBe(true);
    await expectNoA11yViolations(container);
  });

  it("不正な JSON は検証エラーを出す", async () => {
    const user = userEvent.setup();
    const { getByRole, getByLabelText } = render(<MenuImportDialog open onClose={() => {}} />, {
      wrapper: Wrapper,
    });
    await typeJson(user, getByLabelText(i18n.t("menu:importJsonLabel")), "not json");
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));
    const alert = getByRole("alert");
    expect(alert.textContent).toContain(i18n.t("menu:importValidationError"));
    expect(alert.textContent).toContain(i18n.t("menu:importRoot"));
  });

  it("形式エラーはパス付きで表示する", async () => {
    const user = userEvent.setup();
    const { getByRole, getByLabelText } = render(<MenuImportDialog open onClose={() => {}} />, {
      wrapper: Wrapper,
    });
    await typeJson(
      user,
      getByLabelText(i18n.t("menu:importJsonLabel")),
      JSON.stringify({ days: [{ date: "2026-12-10", meals: { dinner: [{}] } }] }),
    );
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));
    expect(getByRole("alert").textContent).toContain("days[0].meals.dinner[0].name");
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("正しい JSON はプレビュー → 登録 → toast・onImported(最初の日付)・onClose", async () => {
    const user = userEvent.setup();
    const onClose = mock(() => {});
    const onImported = mock<(date: string) => void>(() => {});
    const { getByRole, getByLabelText, getByText } = render(
      <MenuImportDialog open onClose={onClose} onImported={onImported} />,
      { wrapper: Wrapper },
    );
    await typeJson(user, getByLabelText(i18n.t("menu:importJsonLabel")), validJson);
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));

    expect(getByText(i18n.t("menu:importPreview"))).toBeDefined();
    expect(getByText("鮭の塩焼き、味噌汁")).toBeDefined();
    expect(getByText("親子丼")).toBeDefined();
    expect(getByText(i18n.t("menu:importPreviewEmptySlot"))).toBeDefined();

    await user.click(getByRole("button", { name: i18n.t("menu:importSubmit") }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const [payload] = mutateAsync.mock.calls[0] as [{ days: unknown[]; source: string }];
    expect(payload.days).toHaveLength(2);
    expect(payload.source).toBe("Muse");
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:importSuccess", { days: 2, recipes: 3 }),
        "success",
      ),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onImported).toHaveBeenCalledWith("2026-12-09");
  });

  it("プレビューから「修正する」で入力に戻る", async () => {
    const user = userEvent.setup();
    const { getByRole, getByLabelText } = render(<MenuImportDialog open onClose={() => {}} />, {
      wrapper: Wrapper,
    });
    await typeJson(user, getByLabelText(i18n.t("menu:importJsonLabel")), validJson);
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));
    await user.click(getByRole("button", { name: i18n.t("menu:importBack") }));
    expect((getByLabelText(i18n.t("menu:importJsonLabel")) as HTMLTextAreaElement).value).toBe(
      validJson,
    );
  });
  it("取り込む日付の既存レシピを読み、書いた枠で削除されるものを示して「置き換えて登録する」にする (#1354)", async () => {
    existingState = {
      data: [
        {
          planned_date: "2026-12-10",
          meal_slot: "dinner",
          cooked_at: "2026-12-10T10:00:00Z",
          image_path: "hh/r/1.webp",
        },
        { planned_date: "2026-12-10", meal_slot: "dinner", cooked_at: null, image_path: null },
        // 書いていない枠（12/10 の昼）は置き換わらない
        { planned_date: "2026-12-10", meal_slot: "lunch", cooked_at: null, image_path: null },
      ],
      isPending: false,
      isError: false,
    };
    const user = userEvent.setup();
    const { container, getByRole, getByLabelText, getByText } = render(
      <MenuImportDialog open onClose={() => {}} />,
      { wrapper: Wrapper },
    );
    await typeJson(user, getByLabelText(i18n.t("menu:importJsonLabel")), validJson);
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));

    expect(existingSpy).toHaveBeenLastCalledWith(["2026-12-09", "2026-12-10"]);
    expect(getByText(i18n.t("menu:importReplaceSummary", { count: 2 }))).toBeDefined();
    expect(
      getByText(
        [
          i18n.t("menu:importReplaceSlot", { count: 2 }),
          i18n.t("menu:importReplaceCooked", { count: 1 }),
          i18n.t("menu:importReplaceImages", { count: 1 }),
        ].join(" · "),
      ),
    ).toBeDefined();
    const submit = getByRole("button", { name: i18n.t("menu:importSubmitReplace") });
    await user.click(submit);
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    await expectNoA11yViolations(container);
  });

  it("既存の献立を確認中は登録できない (#1354)", async () => {
    existingState = { data: undefined, isPending: true, isError: false };
    const user = userEvent.setup();
    const { getByRole, getByLabelText } = render(<MenuImportDialog open onClose={() => {}} />, {
      wrapper: Wrapper,
    });
    await typeJson(user, getByLabelText(i18n.t("menu:importJsonLabel")), validJson);
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));

    expect(getByRole("status").textContent).toBe(i18n.t("menu:importReplaceChecking"));
    expect(
      getByRole("button", { name: i18n.t("menu:importSubmit") }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("前回のキャッシュがあっても、取り直している間は確認中として登録できない (#1369)", async () => {
    // 前回は既存レシピ 0 件だったキャッシュを持ったまま取り直している
    existingState = { data: [], isPending: false, isError: false, isFetching: true };
    const user = userEvent.setup();
    const { getByRole, getByLabelText } = render(<MenuImportDialog open onClose={() => {}} />, {
      wrapper: Wrapper,
    });
    await typeJson(user, getByLabelText(i18n.t("menu:importJsonLabel")), validJson);
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));

    expect(getByRole("status").textContent).toBe(i18n.t("menu:importReplaceChecking"));
    expect(
      getByRole("button", { name: i18n.t("menu:importSubmit") }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("既存の献立を確認できなければ注意文を出し、登録はできる (#1354)", async () => {
    existingState = { data: undefined, isPending: false, isError: true };
    const user = userEvent.setup();
    const { getByRole, getByLabelText, getByText } = render(
      <MenuImportDialog open onClose={() => {}} />,
      { wrapper: Wrapper },
    );
    await typeJson(user, getByLabelText(i18n.t("menu:importJsonLabel")), validJson);
    await user.click(getByRole("button", { name: i18n.t("menu:importValidate") }));

    expect(getByText(i18n.t("menu:importReplaceCheckFailed"))).toBeDefined();
    await user.click(getByRole("button", { name: i18n.t("menu:importSubmit") }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
  });
});
