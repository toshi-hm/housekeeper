import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";

// #1402: オフラインキュー経由の mutation では、キューに積まれる（あとで再送される）
// エラーのトーストを出さない。それ以外のエラーは従来どおりトーストする。

let getUserResult: { data: { user: null }; error: unknown } = {
  data: { user: null },
  error: null,
};
const getUserMock = mock(() => Promise.resolve(getUserResult));

mock.module("@/lib/supabase", () => ({
  supabase: { auth: { getUser: getUserMock }, from: () => ({}) },
}));

const { isQueueableShoppingError, usePurchaseShoppingItem, useUpsertShoppingItem } =
  await import("@/hooks/useShoppingList");
const { ToastContext } = await import("@/lib/toast-context");
const { OfflineError } = await import("@/lib/requireOnline");

const makeWrapper = (toastSpy: (message: string, variant?: string) => void) => {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const stubToast = { toasts: [], toast: toastSpy, dismiss: () => {} };
  return ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(ToastContext, { value: stubToast }, children),
    );
};

const setOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
};

const networkError = () => new TypeError("Failed to fetch");

const purchaseInput = {
  shoppingItemId: "s1",
  itemValues: {
    name: "牛乳",
    barcode: "",
    category_id: null,
    storage_location_id: null,
    units: 1,
    content_amount: 1,
    content_unit: "個",
    opened_remaining: null,
    purchase_date: "",
    expiry_date: "",
    notes: "",
    image_path: "",
  },
  applyMergeFields: false,
};

const runMutation = async (mutateAsync: () => Promise<unknown>) => {
  await act(async () => {
    await mutateAsync().catch(() => {});
  });
};

describe("isQueueableShoppingError", () => {
  test("OfflineError と通信失敗はキューに積まれるエラー", () => {
    expect(isQueueableShoppingError(new OfflineError())).toBe(true);
    expect(isQueueableShoppingError(networkError())).toBe(true);
  });

  test("それ以外のエラーはキューに積まれない", () => {
    expect(isQueueableShoppingError(new Error("Not authenticated"))).toBe(false);
    expect(isQueueableShoppingError(new TypeError("x is undefined"))).toBe(false);
  });
});

describe.each([
  ["usePurchaseShoppingItem", usePurchaseShoppingItem, purchaseInput],
  ["useUpsertShoppingItem", useUpsertShoppingItem, { name: "牛乳" }],
] as const)("%s のエラートースト (#1402)", (_name, useHook, input) => {
  beforeEach(() => {
    setOnline(true);
    getUserResult = { data: { user: null }, error: null };
  });

  test("suppressQueueableErrorToast のとき、通信失敗ではトーストを出さない", async () => {
    getUserResult = { data: { user: null }, error: networkError() };
    const toast = mock(() => {});
    const { result } = renderHook(() => useHook({ suppressQueueableErrorToast: true }), {
      wrapper: makeWrapper(toast),
    });
    await runMutation(() => result.current.mutateAsync(input as never));
    expect(toast).not.toHaveBeenCalled();
  });

  test("suppressQueueableErrorToast のとき、オフラインでもトーストを出さない", async () => {
    setOnline(false);
    const toast = mock(() => {});
    const { result } = renderHook(() => useHook({ suppressQueueableErrorToast: true }), {
      wrapper: makeWrapper(toast),
    });
    await runMutation(() => result.current.mutateAsync(input as never));
    expect(toast).not.toHaveBeenCalled();
  });

  test("suppressQueueableErrorToast のときも、キューに積まれないエラーはトーストする", async () => {
    const toast = mock(() => {});
    const { result } = renderHook(() => useHook({ suppressQueueableErrorToast: true }), {
      wrapper: makeWrapper(toast),
    });
    await runMutation(() => result.current.mutateAsync(input as never));
    expect(toast).toHaveBeenCalledTimes(1);
  });

  test("既定では通信失敗でもトーストする", async () => {
    getUserResult = { data: { user: null }, error: networkError() };
    const toast = mock(() => {});
    const { result } = renderHook(() => useHook(), { wrapper: makeWrapper(toast) });
    await runMutation(() => result.current.mutateAsync(input as never));
    expect(toast).toHaveBeenCalledTimes(1);
  });
});
