import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import React from "react";
import { I18nextProvider } from "react-i18next";

import * as useCustomUnitsModule from "@/hooks/useCustomUnits";
import * as useMfaModule from "@/hooks/useMfa";
import * as useNotifModule from "@/hooks/useNotificationPreferences";
import * as useUserSettingsModule from "@/hooks/useUserSettings";
import i18n from "@/lib/i18n";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";

// Import routerContext via internal path (not public export) to provide a
// minimal router stub so that useRouterState / useNavigate / Link don't throw.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { routerContext } from "../../node_modules/@tanstack/react-router/dist/esm/routerContext.js";
import { SettingsPage } from "./_auth.settings";

// Minimal router state — matches=[] ensures isChildActive is false.
const routerState = {
  status: "idle" as const,
  isFetching: false,
  matches: [] as unknown[],
  pendingMatches: [] as unknown[],
  cachedMatches: [] as unknown[],
  location: { href: "/", pathname: "/", search: {}, searchStr: "", hash: "", state: {} },
  resolvedLocation: { href: "/", pathname: "/", search: {}, searchStr: "", hash: "", state: {} },
};

const stubLocation = { href: "/", pathname: "/", search: {}, searchStr: "", hash: "", state: {} };

const makeStubStore = <T,>(value: T) => ({
  get: () => value,
  subscribe: () => ({ unsubscribe: () => {} }),
});

// useStore (used by useRouterState + Link) needs atom.get() + atom.subscribe()
const stubRouter = {
  navigate: () => Promise.resolve(),
  buildLocation: () => ({
    href: "/",
    pathname: "/",
    search: {},
    searchStr: "",
    hash: "",
    state: {},
    publicHref: "/",
    external: false,
    maskedLocation: undefined,
  }),
  isServer: false,
  basepath: "/",
  options: { defaultStructuralSharing: false, defaultPreload: false },
  protocolAllowlist: ["https", "http"],
  state: routerState,
  stores: {
    __store: makeStubStore(routerState),
    location: makeStubStore(stubLocation),
  },
  history: { createHref: (href: string) => href },
} as unknown as Parameters<typeof routerContext.Provider>[0]["value"];

const makeToastStub = () => {
  const toastFn = mock(() => {});
  const stub: ToastContextValue = { toasts: [], toast: toastFn, dismiss: () => {} };
  return { stub, toastFn };
};

// SecuritySettings (rendered unconditionally inside SettingsPage) calls these
// react-query hooks; even with a QueryClientProvider present, they must be
// mocked so no real Supabase call happens during these tests.
const mockMfaHooks = () => {
  const factorsSpy = spyOn(useMfaModule, "useMfaFactors").mockReturnValue({
    data: [],
    isLoading: false,
  } as unknown as ReturnType<typeof useMfaModule.useMfaFactors>);
  const enrollSpy = spyOn(useMfaModule, "useEnrollTotp").mockReturnValue({
    mutateAsync: mock(async () => ({ factorId: "", qrCodeUri: "", secret: "" })),
    isPending: false,
  } as unknown as ReturnType<typeof useMfaModule.useEnrollTotp>);
  const verifySpy = spyOn(useMfaModule, "useVerifyTotpEnrollment").mockReturnValue({
    mutateAsync: mock(async () => {}),
    isPending: false,
  } as unknown as ReturnType<typeof useMfaModule.useVerifyTotpEnrollment>);
  const unenrollSpy = spyOn(useMfaModule, "useUnenrollTotp").mockReturnValue({
    mutateAsync: mock(async () => {}),
    isPending: false,
  } as unknown as ReturnType<typeof useMfaModule.useUnenrollTotp>);
  return [factorsSpy, enrollSpy, verifySpy, unenrollSpy] as const;
};

const Wrapper = (toastStub: ToastContextValue) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  queryClient.setQueryData(["custom-units"], []);
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <routerContext.Provider value={stubRouter}>
        <I18nextProvider i18n={i18n}>
          <ToastContext.Provider value={toastStub}>{children}</ToastContext.Provider>
        </I18nextProvider>
      </routerContext.Provider>
    </QueryClientProvider>
  );
};

describe("SettingsPage - expiryWarningDays validation", () => {
  let settingsSpy: ReturnType<typeof spyOn>;
  let updateSpy: ReturnType<typeof spyOn>;
  let notifSpy: ReturnType<typeof spyOn>;
  let updateNotifSpy: ReturnType<typeof spyOn>;
  let mfaSpies: readonly ReturnType<typeof spyOn>[];
  let testNotifSpy: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  // bun test preloads src/test/setup.ts once and runs every test file in the
  // same process, so leaving the shared `i18n` singleton on "ja" here leaks
  // into whichever file runs next (see #772).
  afterAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    settingsSpy = spyOn(useUserSettingsModule, "useUserSettings").mockReturnValue({
      data: { expiry_warning_days: 3, language: "ja" },
      isLoading: false,
    } as ReturnType<typeof useUserSettingsModule.useUserSettings>);

    updateSpy = spyOn(useUserSettingsModule, "useUpdateUserSettings").mockReturnValue({
      mutateAsync: mock(async () => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);

    notifSpy = spyOn(useNotifModule, "useNotificationPreferences").mockReturnValue({
      data: null,
      isLoading: false,
    } as ReturnType<typeof useNotifModule.useNotificationPreferences>);

    updateNotifSpy = spyOn(useNotifModule, "useUpdateNotificationPreferences").mockReturnValue({
      mutateAsync: mock(async () => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useUpdateNotificationPreferences>);

    mfaSpies = mockMfaHooks();
    testNotifSpy = spyOn(useNotifModule, "useTestNotification").mockReturnValue({
      mutate: mock(() => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useTestNotification>);
  });

  afterEach(() => {
    settingsSpy.mockRestore();
    updateSpy.mockRestore();
    notifSpy.mockRestore();
    updateNotifSpy.mockRestore();
    mfaSpies.forEach((s) => s.mockRestore());
    testNotifSpy.mockRestore();
    cleanup();
  });

  it("戻るボタン・カスタム単位追加ボタンにaria-labelが付与されている(#862)", () => {
    const { stub } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    expect(getAllByRole("button", { name: /戻る|Back/ }).length).toBeGreaterThan(0);
    expect(getAllByRole("button", { name: /追加|Add/ }).length).toBeGreaterThan(0);
  });

  it("下部ナビから外した統計と、AI エージェント連携へのリンクがある (agent-menu R1)", () => {
    const { stub } = makeToastStub();
    const { getByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    expect(getByRole("link", { name: i18n.t("common:navStats") })).toBeDefined();
    expect(getByRole("link", { name: i18n.t("menu:agentApiTitle") })).toBeDefined();
  });

  it("shows error toast when value is above 30", () => {
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getAllByRole("spinbutton")[0]!;
    fireEvent.blur(input, { target: { value: "31" } });

    expect(toastFn).toHaveBeenCalledWith("警告日数は1〜30日の範囲で入力してください", "error");
  });

  it("shows error toast when value is 0 (below minimum)", () => {
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getAllByRole("spinbutton")[0]!;
    fireEvent.blur(input, { target: { value: "0" } });

    expect(toastFn).toHaveBeenCalledWith("警告日数は1〜30日の範囲で入力してください", "error");
  });

  it("shows error toast when value is not a number", () => {
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getAllByRole("spinbutton")[0]!;
    fireEvent.blur(input, { target: { value: "abc" } });

    expect(toastFn).toHaveBeenCalledWith("警告日数は1〜30日の範囲で入力してください", "error");
  });

  it("does not call updateSettings for invalid value above 30", async () => {
    const mutateAsync = mock(async () => {});
    updateSpy.mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getAllByRole("spinbutton")[0]!;
    fireEvent.blur(input, { target: { value: "99" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("calls updateSettings with valid value and shows success toast", async () => {
    const mutateAsync = mock(async () => {});
    updateSpy.mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getAllByRole("spinbutton")[0]!;
    fireEvent.blur(input, { target: { value: "7" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).toHaveBeenCalledWith({ expiry_warning_days: 7 });
    expect(toastFn).toHaveBeenCalledWith("設定を保存しました", "success");
  });
});

describe("SettingsPage - 数値入力のa11y・保存挙動 (#1203)", () => {
  let settingsSpy: ReturnType<typeof spyOn>;
  let updateSpy: ReturnType<typeof spyOn>;
  let notifSpy: ReturnType<typeof spyOn>;
  let updateNotifSpy: ReturnType<typeof spyOn>;
  let mfaSpies: readonly ReturnType<typeof spyOn>[];
  let testNotifSpy: ReturnType<typeof spyOn>;
  const mutateAsync = mock(async () => {});

  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  afterAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    mutateAsync.mockClear();
    settingsSpy = spyOn(useUserSettingsModule, "useUserSettings").mockReturnValue({
      data: { expiry_warning_days: 3, language: "ja" },
      isLoading: false,
    } as ReturnType<typeof useUserSettingsModule.useUserSettings>);
    updateSpy = spyOn(useUserSettingsModule, "useUpdateUserSettings").mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    notifSpy = spyOn(useNotifModule, "useNotificationPreferences").mockReturnValue({
      data: null,
      isLoading: false,
    } as ReturnType<typeof useNotifModule.useNotificationPreferences>);
    updateNotifSpy = spyOn(useNotifModule, "useUpdateNotificationPreferences").mockReturnValue({
      mutateAsync: mock(async () => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useUpdateNotificationPreferences>);
    mfaSpies = mockMfaHooks();
    testNotifSpy = spyOn(useNotifModule, "useTestNotification").mockReturnValue({
      mutate: mock(() => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useTestNotification>);
  });

  afterEach(() => {
    settingsSpy.mockRestore();
    updateSpy.mockRestore();
    notifSpy.mockRestore();
    updateNotifSpy.mockRestore();
    mfaSpies.forEach((s) => s.mockRestore());
    testNotifSpy.mockRestore();
    cleanup();
  });

  it("期限警告日数の入力がラベルに関連付けられている", () => {
    const { stub } = makeToastStub();
    const { getAllByLabelText } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = document.getElementById("expiry_warning_days");
    expect(input).not.toBeNull();
    expect(getAllByLabelText("日前").some((el) => el === input)).toBe(true);
  });

  it("値を変えずにフォーカスを外しても保存しない", async () => {
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    fireEvent.blur(getAllByRole("spinbutton")[0]!, { target: { value: "3" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).not.toHaveBeenCalled();
    expect(toastFn).not.toHaveBeenCalled();
  });

  it("範囲外の値は保存済みの値に戻り、インラインエラーと aria-invalid が出る", async () => {
    const { stub } = makeToastStub();
    const { getAllByRole, findByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getAllByRole("spinbutton")[0]! as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);

    const alert = await findByRole("alert");
    expect(alert.textContent).toBe("警告日数は1〜30日の範囲で入力してください");
    expect(input.value).toBe("3");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("expiry_warning_days-error");
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

describe("SettingsPage - default unit", () => {
  let settingsSpy: ReturnType<typeof spyOn>;
  let updateSpy: ReturnType<typeof spyOn>;
  let notifSpy: ReturnType<typeof spyOn>;
  let updateNotifSpy: ReturnType<typeof spyOn>;
  let mfaSpies: readonly ReturnType<typeof spyOn>[];
  let testNotifSpy: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  // bun test preloads src/test/setup.ts once and runs every test file in the
  // same process, so leaving the shared `i18n` singleton on "ja" here leaks
  // into whichever file runs next (see #772).
  afterAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    settingsSpy = spyOn(useUserSettingsModule, "useUserSettings").mockReturnValue({
      data: { expiry_warning_days: 3, language: "ja", default_unit: "本" },
      isLoading: false,
    } as ReturnType<typeof useUserSettingsModule.useUserSettings>);

    updateSpy = spyOn(useUserSettingsModule, "useUpdateUserSettings").mockReturnValue({
      mutateAsync: mock(async () => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);

    notifSpy = spyOn(useNotifModule, "useNotificationPreferences").mockReturnValue({
      data: null,
      isLoading: false,
    } as ReturnType<typeof useNotifModule.useNotificationPreferences>);

    updateNotifSpy = spyOn(useNotifModule, "useUpdateNotificationPreferences").mockReturnValue({
      mutateAsync: mock(async () => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useUpdateNotificationPreferences>);

    mfaSpies = mockMfaHooks();
    testNotifSpy = spyOn(useNotifModule, "useTestNotification").mockReturnValue({
      mutate: mock(() => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useTestNotification>);
  });

  afterEach(() => {
    settingsSpy.mockRestore();
    updateSpy.mockRestore();
    notifSpy.mockRestore();
    updateNotifSpy.mockRestore();
    mfaSpies.forEach((s) => s.mockRestore());
    testNotifSpy.mockRestore();
    cleanup();
  });

  const findDefaultUnitSelect = (comboboxes: HTMLElement[]) =>
    comboboxes.find((el) =>
      Array.from((el as HTMLSelectElement).options).some((o) => o.value === "kg"),
    ) as HTMLSelectElement;

  it("shows the current default unit as selected", () => {
    const { stub } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const select = findDefaultUnitSelect(getAllByRole("combobox"));
    expect(select.value).toBe("本");
  });

  it("offers custom units, and keeps showing a default unit that was deleted (#1506)", () => {
    const unitsSpy = spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [{ id: "u1", user_id: "user-1", name: "缶", created_at: "" }],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    settingsSpy.mockReturnValue({
      data: { expiry_warning_days: 3, language: "ja", default_unit: "パック" },
      isLoading: false,
    } as ReturnType<typeof useUserSettingsModule.useUserSettings>);
    const { stub } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const select = findDefaultUnitSelect(getAllByRole("combobox"));
    expect(Array.from(select.options, (option) => option.value)).toContain("缶");
    expect(select.value).toBe("パック");
    unitsSpy.mockRestore();
  });

  it("leaves the failure toast to the mutation, so it is not shown twice (#1507)", async () => {
    updateSpy.mockReturnValue({
      mutateAsync: mock(() => Promise.reject(new Error("failed"))),
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    fireEvent.change(findDefaultUnitSelect(getAllByRole("combobox")), { target: { value: "kg" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(toastFn).not.toHaveBeenCalled();
  });

  it("saves the newly selected default unit", async () => {
    const mutateAsync = mock(async () => {});
    updateSpy.mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const select = findDefaultUnitSelect(getAllByRole("combobox"));
    fireEvent.change(select, { target: { value: "kg" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).toHaveBeenCalledWith({ default_unit: "kg" });
    expect(toastFn).toHaveBeenCalledWith("設定を保存しました", "success");
  });
});

describe("SettingsPage - monthlyBudget validation (#991)", () => {
  let settingsSpy: ReturnType<typeof spyOn>;
  let updateSpy: ReturnType<typeof spyOn>;
  let notifSpy: ReturnType<typeof spyOn>;
  let updateNotifSpy: ReturnType<typeof spyOn>;
  let mfaSpies: readonly ReturnType<typeof spyOn>[];
  let testNotifSpy: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  // bun test preloads src/test/setup.ts once and runs every test file in the
  // same process, so leaving the shared `i18n` singleton on "ja" here leaks
  // into whichever file runs next (see #772).
  afterAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    settingsSpy = spyOn(useUserSettingsModule, "useUserSettings").mockReturnValue({
      data: { expiry_warning_days: 3, language: "ja", monthly_budget: 30000 },
      isLoading: false,
    } as ReturnType<typeof useUserSettingsModule.useUserSettings>);

    updateSpy = spyOn(useUserSettingsModule, "useUpdateUserSettings").mockReturnValue({
      mutateAsync: mock(async () => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);

    notifSpy = spyOn(useNotifModule, "useNotificationPreferences").mockReturnValue({
      data: null,
      isLoading: false,
    } as ReturnType<typeof useNotifModule.useNotificationPreferences>);

    updateNotifSpy = spyOn(useNotifModule, "useUpdateNotificationPreferences").mockReturnValue({
      mutateAsync: mock(async () => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useUpdateNotificationPreferences>);

    mfaSpies = mockMfaHooks();
    testNotifSpy = spyOn(useNotifModule, "useTestNotification").mockReturnValue({
      mutate: mock(() => {}),
      isPending: false,
    } as unknown as ReturnType<typeof useNotifModule.useTestNotification>);
  });

  afterEach(() => {
    settingsSpy.mockRestore();
    updateSpy.mockRestore();
    notifSpy.mockRestore();
    updateNotifSpy.mockRestore();
    mfaSpies.forEach((s) => s.mockRestore());
    testNotifSpy.mockRestore();
    cleanup();
  });

  // spinbutton order on the page: [0] expiryWarningDays, [1] lowStockForecastDays,
  // [2] monthlyBudget.
  const getMonthlyBudgetInput = (spinbuttons: HTMLElement[]) => spinbuttons[2]!;

  it("shows the current monthly budget value", () => {
    const { stub } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getMonthlyBudgetInput(getAllByRole("spinbutton")) as HTMLInputElement;
    expect(input.value).toBe("30000");
  });

  it("shows error toast when value is negative", () => {
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getMonthlyBudgetInput(getAllByRole("spinbutton"));
    fireEvent.blur(input, { target: { value: "-1" } });

    expect(toastFn).toHaveBeenCalledWith("予算は1以上の数値で入力してください", "error");
  });

  // #1046: 0は保存自体は成功するのに BudgetBanner が常に非表示になり、ユーザーが
  // 気づけないまま機能が無効化された状態になるため、無効値として拒否する。
  it("shows error toast when value is 0 (#1046)", () => {
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getMonthlyBudgetInput(getAllByRole("spinbutton"));
    fireEvent.blur(input, { target: { value: "0" } });

    expect(toastFn).toHaveBeenCalledWith("予算は1以上の数値で入力してください", "error");
  });

  it("does not call updateSettings for an invalid 0 value (#1046)", async () => {
    const mutateAsync = mock(async () => {});
    updateSpy.mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getMonthlyBudgetInput(getAllByRole("spinbutton"));
    fireEvent.blur(input, { target: { value: "0" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("does not call updateSettings for an invalid negative value", async () => {
    const mutateAsync = mock(async () => {});
    updateSpy.mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getMonthlyBudgetInput(getAllByRole("spinbutton"));
    fireEvent.blur(input, { target: { value: "-5" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("calls updateSettings with valid value and shows success toast", async () => {
    const mutateAsync = mock(async () => {});
    updateSpy.mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getMonthlyBudgetInput(getAllByRole("spinbutton"));
    fireEvent.blur(input, { target: { value: "50000" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).toHaveBeenCalledWith({ monthly_budget: 50000 });
    expect(toastFn).toHaveBeenCalledWith("設定を保存しました", "success");
  });

  it("clears the budget back to unset (null) when the input is left blank (#991)", async () => {
    const mutateAsync = mock(async () => {});
    updateSpy.mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>);
    const { stub, toastFn } = makeToastStub();
    const { getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const input = getMonthlyBudgetInput(getAllByRole("spinbutton"));
    fireEvent.blur(input, { target: { value: "" } });
    await new Promise((r) => setTimeout(r, 10));

    expect(mutateAsync).toHaveBeenCalledWith({ monthly_budget: null });
    expect(toastFn).toHaveBeenCalledWith("設定を保存しました", "success");
  });
});

describe("SettingsPage - カスタム単位の削除確認 (#1244)", () => {
  let spies: readonly ReturnType<typeof spyOn>[];
  let deleteMutateAsync: ReturnType<typeof mock>;

  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  afterAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    deleteMutateAsync = mock(async () => {});
    spies = [
      spyOn(useUserSettingsModule, "useUserSettings").mockReturnValue({
        data: { expiry_warning_days: 3, language: "ja" },
        isLoading: false,
      } as ReturnType<typeof useUserSettingsModule.useUserSettings>),
      spyOn(useUserSettingsModule, "useUpdateUserSettings").mockReturnValue({
        mutateAsync: mock(async () => {}),
        isPending: false,
      } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>),
      spyOn(useNotifModule, "useNotificationPreferences").mockReturnValue({
        data: null,
        isLoading: false,
      } as ReturnType<typeof useNotifModule.useNotificationPreferences>),
      spyOn(useNotifModule, "useUpdateNotificationPreferences").mockReturnValue({
        mutateAsync: mock(async () => {}),
        isPending: false,
      } as unknown as ReturnType<typeof useNotifModule.useUpdateNotificationPreferences>),
      spyOn(useNotifModule, "useTestNotification").mockReturnValue({
        mutate: mock(() => {}),
        isPending: false,
      } as unknown as ReturnType<typeof useNotifModule.useTestNotification>),
      spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
        data: [{ id: "unit-1", name: "缶" }],
        isLoading: false,
      } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>),
      spyOn(useCustomUnitsModule, "useDeleteCustomUnit").mockReturnValue({
        mutateAsync: deleteMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useCustomUnitsModule.useDeleteCustomUnit>),
      ...mockMfaHooks(),
    ];
  });

  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
    cleanup();
  });

  it("削除ボタンを押しただけでは削除せず、確認後に削除する", async () => {
    const { stub } = makeToastStub();
    const { getByRole, getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    // 一覧のチップ内の削除ボタン(aria-label=削除)
    fireEvent.click(getAllByRole("button", { name: "削除" })[0]!);
    expect(deleteMutateAsync).not.toHaveBeenCalled();

    const dialog = getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "削除" }));
    await new Promise((r) => setTimeout(r, 10));

    expect(deleteMutateAsync).toHaveBeenCalledWith("unit-1");
  });

  it("確認ダイアログをキャンセルすると削除しない", async () => {
    const { stub } = makeToastStub();
    const { getByRole, getAllByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    fireEvent.click(getAllByRole("button", { name: "削除" })[0]!);
    fireEvent.click(within(getByRole("alertdialog")).getByRole("button", { name: /キャンセル/ }));
    await new Promise((r) => setTimeout(r, 10));

    expect(deleteMutateAsync).not.toHaveBeenCalled();
  });
});

describe("SettingsPage 取得エラー表示 (#1259)", () => {
  let spies: readonly ReturnType<typeof spyOn>[];
  let refetchSettings: ReturnType<typeof mock>;
  let refetchUnits: ReturnType<typeof mock>;

  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  afterAll(async () => {
    await i18n.changeLanguage("en");
  });

  const setup = (opts: { settingsError: boolean; unitsError: boolean; refetchError?: boolean }) => {
    refetchSettings = mock(async () => {});
    refetchUnits = mock(async () => {});
    spies = [
      spyOn(useUserSettingsModule, "useUserSettings").mockReturnValue({
        data: opts.settingsError ? undefined : { expiry_warning_days: 3, language: "ja" },
        isLoading: false,
        isError: opts.settingsError || opts.refetchError === true,
        isLoadingError: opts.settingsError,
        refetch: refetchSettings,
      } as unknown as ReturnType<typeof useUserSettingsModule.useUserSettings>),
      spyOn(useUserSettingsModule, "useUpdateUserSettings").mockReturnValue({
        mutateAsync: mock(async () => {}),
        isPending: false,
      } as unknown as ReturnType<typeof useUserSettingsModule.useUpdateUserSettings>),
      spyOn(useNotifModule, "useNotificationPreferences").mockReturnValue({
        data: null,
        isLoading: false,
      } as ReturnType<typeof useNotifModule.useNotificationPreferences>),
      spyOn(useNotifModule, "useUpdateNotificationPreferences").mockReturnValue({
        mutateAsync: mock(async () => {}),
        isPending: false,
      } as unknown as ReturnType<typeof useNotifModule.useUpdateNotificationPreferences>),
      spyOn(useNotifModule, "useTestNotification").mockReturnValue({
        mutate: mock(() => {}),
        isPending: false,
      } as unknown as ReturnType<typeof useNotifModule.useTestNotification>),
      spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: opts.unitsError,
        isLoadingError: opts.unitsError,
        refetch: refetchUnits,
      } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>),
      ...mockMfaHooks(),
    ];
  };

  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
    cleanup();
  });

  it("設定の取得に失敗したらエラーと再試行ボタンを表示する", () => {
    setup({ settingsError: true, unitsError: false });
    const { stub } = makeToastStub();
    const { getByRole } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const alert = getByRole("alert");
    expect(alert.textContent).toContain("設定の読み込みに失敗しました");
    fireEvent.click(within(alert).getByRole("button", { name: "再試行" }));
    expect(refetchSettings).toHaveBeenCalledTimes(1);
  });

  it("読み込み済みの設定があれば、再取得に失敗しても表示を続ける (#1592)", () => {
    setup({ settingsError: false, unitsError: false, refetchError: true });
    const { stub } = makeToastStub();
    const { container, queryByText } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    expect(queryByText("設定の読み込みに失敗しました")).toBeNull();
    expect(container.querySelector<HTMLInputElement>("#expiry_warning_days")?.value).toBe("3");
  });

  it("カスタム単位の取得に失敗したら「カスタム単位がありません」ではなくエラーを表示する", () => {
    setup({ settingsError: false, unitsError: true });
    const { stub } = makeToastStub();
    const { getByRole, queryByText } = render(<SettingsPage />, { wrapper: Wrapper(stub) });

    const alert = getByRole("alert");
    expect(alert.textContent).toContain("カスタム単位の読み込みに失敗しました");
    expect(queryByText("カスタム単位がありません")).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "再試行" }));
    expect(refetchUnits).toHaveBeenCalledTimes(1);
  });
});
