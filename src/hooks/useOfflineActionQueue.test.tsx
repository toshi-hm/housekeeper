import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, spyOn, test, vi } from "bun:test";
import { createElement, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import {
  OFFLINE_QUEUE_RETRY_BASE_MS,
  OFFLINE_QUEUE_RETRY_MAX_MS,
  useOfflineActionQueue,
} from "@/hooks/useOfflineActionQueue";
import i18n from "@/lib/i18n";
import { readOfflineActionQueue } from "@/lib/offlineActionQueue";
import * as offlinePendingPurchaseImageModule from "@/lib/offlinePendingPurchaseImage";
import { ConcurrentUpdateError, OfflineError } from "@/lib/requireOnline";
import {
  ToastContext,
  type ToastContextValue,
  type ToastOptions,
  type ToastVariant,
} from "@/lib/toast-context";
import type { ItemFormValues } from "@/types/item";
import type { PurchaseInput, UpsertShoppingItemInput } from "@/types/shopping";

interface ToastCall {
  message: string;
  variant?: ToastVariant;
  options?: ToastOptions;
}

const makeWrapper = (toastCalls: ToastCall[]) => {
  const toast = mock((message: string, variant?: ToastVariant, options?: ToastOptions) => {
    toastCalls.push({ message, variant, options });
    return `toast-${toastCalls.length}`;
  });
  const dismiss = mock(() => {});
  const value: ToastContextValue = { toasts: [], toast, dismiss };
  const Wrapper = ({ children }: { children: ReactNode }) =>
    createElement(I18nextProvider, { i18n }, createElement(ToastContext, { value }, children));
  return { Wrapper, toast };
};

const makeFormValues = (overrides: Partial<ItemFormValues> = {}): ItemFormValues => ({
  name: "テスト商品",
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
  ...overrides,
});

const purchaseInput = (id: string): PurchaseInput => ({
  shoppingItemId: id,
  itemValues: makeFormValues({ name: id }),
  applyMergeFields: false,
});

const addAlertInput = (id: string): UpsertShoppingItemInput => ({
  name: id,
  linked_item_id: id,
});

const setOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
};

describe("useOfflineActionQueue", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setOnline(true);
  });

  test("オンライン時はそのまま実行し、実行結果を status: sent で返す", async () => {
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    let outcome;
    await act(async () => {
      outcome = await result.current.queuePurchase(purchaseInput("s1"));
    });

    expect(purchase).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ status: "sent", result: { id: "created-item" } });
    expect(readOfflineActionQueue()).toHaveLength(0);
  });

  test("オフライン時はpurchaseを呼ばずにキューへ積み、status: queued を返す", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    let outcome;
    await act(async () => {
      outcome = await result.current.queuePurchase(purchaseInput("s1"));
    });

    expect(purchase).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: "queued" });
    const persisted = readOfflineActionQueue();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.kind).toBe("purchase");
    expect(persisted[0]?.payload).toEqual(purchaseInput("s1"));
    expect(result.current.queueLength).toBe(1);
  });

  test("オフライン時はaddAlertを呼ばずにキューへ積み、status: queued を返す", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    let outcome;
    await act(async () => {
      outcome = await result.current.queueAddAlert(addAlertInput("item-1"));
    });

    expect(addAlert).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: "queued" });
    const persisted = readOfflineActionQueue();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.kind).toBe("add-alert");
  });

  test("世帯変更後は以前の世帯のqueueを再生せず、queueを保持する", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { result, rerender } = renderHook(
      ({ householdId }: { householdId: string }) =>
        useOfflineActionQueue({
          householdId,
          getCurrentHouseholdId: async () => householdId,
          purchase,
          addAlert,
        }),
      { initialProps: { householdId: "household-1" }, wrapper: Wrapper },
    );

    await act(async () => {
      await result.current.queuePurchase(purchaseInput("s1"));
    });
    expect(result.current.queuedActions[0]?.householdId).toBe("household-1");

    rerender({ householdId: "household-2" });
    expect(result.current.householdMismatch).toBe(true);
    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });

    expect(purchase).not.toHaveBeenCalled();
    expect(result.current.queueLength).toBe(1);
    expect(result.current.householdMismatch).toBe(true);

    rerender({ householdId: "household-1" });
    await act(async () => {
      result.current.retryQueuedActions();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(purchase).toHaveBeenCalledTimes(1));
    expect(result.current.queueLength).toBe(0);
  });

  test("世帯IDが未取得ならオフライン操作をqueueせずブロックする", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: null,
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      { wrapper: Wrapper },
    );

    await expect(result.current.queueAddAlert(addAlertInput("item-1"))).resolves.toEqual({
      status: "blocked",
    });
    expect(readOfflineActionQueue()).toHaveLength(0);
  });

  test("オンライン判定後にOfflineErrorが投げられた場合(競合状態)もキューへ積む", async () => {
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => {
      throw new OfflineError();
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    let outcome;
    await act(async () => {
      outcome = await result.current.queuePurchase(purchaseInput("s1"));
    });

    expect(outcome).toEqual({ status: "queued" });
    expect(readOfflineActionQueue()).toHaveLength(1);
  });

  test("OfflineError以外のエラーはそのまま呼び出し元に伝播し、キューには積まない", async () => {
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => {
      throw new Error("boom");
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await expect(result.current.queuePurchase(purchaseInput("s1"))).rejects.toThrow("boom");
    expect(readOfflineActionQueue()).toHaveLength(0);
  });

  test("マウント時に既にオンラインでキューが残っていれば即座にリプレイする", async () => {
    // 前回セッションでオフラインのまま積まれた想定
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const { Wrapper: setupWrapper } = makeWrapper(toastCalls);
    const setupPurchase = mock(async () => ({ id: "x" }));
    const setupAddAlert = mock(async () => ({ id: "x" }));
    const { result: setupResult, unmount } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase: setupPurchase,
          addAlert: setupAddAlert,
        }),
      { wrapper: setupWrapper },
    );
    await act(async () => {
      await setupResult.current.queuePurchase(purchaseInput("s1"));
    });
    unmount();
    expect(readOfflineActionQueue()).toHaveLength(1);

    // オンラインに戻ってから新規マウント
    setOnline(true);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: makeWrapper(toastCalls).Wrapper,
      },
    );

    await waitFor(() => {
      expect(purchase).toHaveBeenCalledTimes(1);
    });
    expect(purchase).toHaveBeenCalledWith(purchaseInput("s1"));
    expect(readOfflineActionQueue()).toHaveLength(0);
    await waitFor(() => {
      expect(toastCalls.some((c) => c.variant === "success")).toBe(true);
    });
  });

  test("再接続(onlineイベント)で積まれたアクションを順にリプレイし、成功したものをキューから除去する", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { Wrapper } = makeWrapper(toastCalls);

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await act(async () => {
      await result.current.queuePurchase(purchaseInput("s1"));
      await result.current.queueAddAlert(addAlertInput("item-1"));
    });
    expect(readOfflineActionQueue()).toHaveLength(2);

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(purchase).toHaveBeenCalledTimes(1);
      expect(addAlert).toHaveBeenCalledTimes(1);
    });
    expect(purchase).toHaveBeenCalledWith(purchaseInput("s1"));
    expect(addAlert).toHaveBeenCalledWith(addAlertInput("item-1"));
    expect(readOfflineActionQueue()).toHaveLength(0);
    await waitFor(() => {
      expect(toastCalls.some((c) => c.message.includes("2"))).toBe(true);
    });
  });

  test("リプレイ中に1件がConcurrentUpdateErrorで失敗しても、そのアクションだけキューから除去し残りは継続する", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const purchase = mock(async (input: PurchaseInput) => {
      if (input.shoppingItemId === "conflict") throw new ConcurrentUpdateError();
      return { id: "created-item" };
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { Wrapper } = makeWrapper(toastCalls);

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await act(async () => {
      await result.current.queuePurchase(purchaseInput("conflict"));
      await result.current.queuePurchase(purchaseInput("ok"));
    });
    expect(readOfflineActionQueue()).toHaveLength(2);

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(purchase).toHaveBeenCalledTimes(2);
    });
    // 競合した分・成功した分の両方がキューから除去され、残らない
    expect(readOfflineActionQueue()).toHaveLength(0);
  });

  test("リプレイ中に再びオフラインになった(OfflineError)場合、そのアクション以降をキューに残したままリプレイを打ち切る", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const purchase = mock(async (input: PurchaseInput) => {
      if (input.shoppingItemId === "goes-offline") throw new OfflineError();
      return { id: "created-item" };
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { Wrapper } = makeWrapper(toastCalls);

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await act(async () => {
      await result.current.queuePurchase(purchaseInput("goes-offline"));
      await result.current.queuePurchase(purchaseInput("never-reached"));
    });
    expect(readOfflineActionQueue()).toHaveLength(2);

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // 1件目でOfflineErrorが起きたため打ち切られ、両方ともキューに残る
    expect(purchase).toHaveBeenCalledTimes(1);
    expect(readOfflineActionQueue()).toHaveLength(2);
  });

  // #1022: navigator.onLine は true のままでも、実際のfetch自体が失敗する
  // (弱電波・輻輳等)ケースの回帰テスト。
  test("オンライン判定がtrueでも、fetch失敗(TypeError)ならキューへ積む(purchase)", async () => {
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => {
      throw new TypeError("Failed to fetch");
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    let outcome;
    await act(async () => {
      outcome = await result.current.queuePurchase(purchaseInput("s1"));
    });

    expect(outcome).toEqual({ status: "queued" });
    expect(readOfflineActionQueue()).toHaveLength(1);
  });

  // #1398: postgrest-js は fetch 失敗を `"TypeError: Failed to fetch"` という message の
  // 結果に変換し、呼び出し側が `new Error(error.message)` で投げ直す。
  test('ラップされた Error("TypeError: Failed to fetch") でもキューへ積む(purchase)', async () => {
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => {
      throw new Error("TypeError: Failed to fetch");
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    let outcome;
    await act(async () => {
      outcome = await result.current.queuePurchase(purchaseInput("s1"));
    });

    expect(outcome).toEqual({ status: "queued" });
    expect(readOfflineActionQueue()).toHaveLength(1);
  });

  test("オンライン判定がtrueでも、fetch失敗(TypeError)ならキューへ積む(addAlert)", async () => {
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => {
      throw new TypeError("NetworkError when attempting to fetch resource.");
    });

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    let outcome;
    await act(async () => {
      outcome = await result.current.queueAddAlert(addAlertInput("item-1"));
    });

    expect(outcome).toEqual({ status: "queued" });
    expect(readOfflineActionQueue()).toHaveLength(1);
  });

  test("fetch失敗と無関係なTypeErrorはキューに積まずそのまま伝播する", async () => {
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => {
      throw new TypeError("Cannot read properties of undefined (reading 'foo')");
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await expect(result.current.queuePurchase(purchaseInput("s1"))).rejects.toThrow();
    expect(readOfflineActionQueue()).toHaveLength(0);
  });

  // #1021: 恒久的エラー(バリデーション等)は該当アクションだけ破棄して以降の
  // リプレイを継続する回帰テスト。
  test("リプレイ中に1件が恒久的エラー(NOT NULL制約違反)で失敗した場合、そのアクションを破棄して残りは継続する", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const purchase = mock(async (input: PurchaseInput) => {
      if (input.shoppingItemId === "invalid") {
        throw new Error('null value in column "name" violates not-null constraint');
      }
      return { id: "created-item" };
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { Wrapper } = makeWrapper(toastCalls);

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await act(async () => {
      await result.current.queuePurchase(purchaseInput("invalid"));
      await result.current.queuePurchase(purchaseInput("ok"));
    });
    expect(readOfflineActionQueue()).toHaveLength(2);

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(purchase).toHaveBeenCalledTimes(2);
    });
    // 恒久的エラーの分・成功した分の両方がキューから除去され、残らない
    // (1件目の恒久的失敗で止まらず、2件目が同期される)
    expect(readOfflineActionQueue()).toHaveLength(0);
    await waitFor(() => {
      expect(toastCalls.some((c) => c.variant === "error" && c.message.includes("1"))).toBe(true);
    });
  });

  test("恒久的エラーで破棄されたアクションの後続も、通常のネットワークエラーが起きればそこで打ち切られキューに残る", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const purchase = mock(async (input: PurchaseInput) => {
      if (input.shoppingItemId === "invalid") {
        throw new Error('null value in column "name" violates not-null constraint');
      }
      throw new TypeError("Failed to fetch");
    });
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { Wrapper } = makeWrapper(toastCalls);

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await act(async () => {
      await result.current.queuePurchase(purchaseInput("invalid"));
      await result.current.queuePurchase(purchaseInput("transient"));
    });
    expect(readOfflineActionQueue()).toHaveLength(2);

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(purchase).toHaveBeenCalledTimes(2);
    });
    // 恒久的エラーの1件目は破棄されるが、2件目は一時的なネットワークエラーの
    // ためキューに残ったままリプレイが打ち切られる。
    const remaining = readOfflineActionQueue();
    expect(remaining).toHaveLength(1);
    const remainingAction = remaining[0];
    expect(remainingAction?.kind).toBe("purchase");
    expect(
      remainingAction?.kind === "purchase" ? remainingAction.payload.shoppingItemId : undefined,
    ).toBe("transient");
  });

  // #1021: キュー内容の公開・個別破棄API
  test("queuedActionsでキュー内容を取得でき、discardQueuedActionで個別に手動破棄できる", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));
    const { Wrapper } = makeWrapper(toastCalls);

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      {
        wrapper: Wrapper,
      },
    );

    await act(async () => {
      await result.current.queuePurchase(purchaseInput("s1"));
      await result.current.queueAddAlert(addAlertInput("item-1"));
    });

    expect(result.current.queuedActions).toHaveLength(2);
    expect(result.current.queuedActions.map((a) => a.kind)).toEqual(["purchase", "add-alert"]);

    const idToDiscard = result.current.queuedActions[0]?.id;
    expect(idToDiscard).toBeTruthy();
    act(() => {
      if (idToDiscard) result.current.discardQueuedAction(idToDiscard);
    });

    expect(result.current.queuedActions).toHaveLength(1);
    expect(result.current.queuedActions[0]?.kind).toBe("add-alert");
    expect(readOfflineActionQueue()).toHaveLength(1);
    // 手動破棄はネットワーク同期を試みない
    expect(purchase).not.toHaveBeenCalled();
  });

  test("オフラインで同じ購入確定・同じアラート追加を押し直しても二重に積まない (#1379)", async () => {
    setOnline(false);
    const toastCalls: ToastCall[] = [];
    const { Wrapper } = makeWrapper(toastCalls);
    const purchase = mock(async () => ({ id: "created-item" }));
    const addAlert = mock(async () => ({ id: "shopping-1" }));

    const { result } = renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert,
        }),
      { wrapper: Wrapper },
    );

    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        expect(await result.current.queuePurchase(purchaseInput("s1"))).toEqual({
          status: "queued",
        });
      });
      await act(async () => {
        expect(await result.current.queueAddAlert(addAlertInput("i1"))).toEqual({
          status: "queued",
        });
      });
    }

    const persisted = readOfflineActionQueue();
    expect(persisted.map((action) => action.kind)).toEqual(["purchase", "add-alert"]);
    expect(result.current.queueLength).toBe(2);
  });

  // #1020: オフラインキュー経由の購入確定で選択済み画像が同期されず消失する問題の回帰テスト。
  describe("画像添付の購入確定 (#1020)", () => {
    test("オフライン時にpendingImageFileを渡すと、キューに積んだアクションのidをキーに画像を保存する", async () => {
      const storeSpy = spyOn(
        offlinePendingPurchaseImageModule,
        "storePendingPurchaseImage",
      ).mockResolvedValue(undefined);
      setOnline(false);
      const toastCalls: ToastCall[] = [];
      const { Wrapper } = makeWrapper(toastCalls);
      const purchase = mock(async () => ({ id: "created-item" }));
      const addAlert = mock(async () => ({ id: "shopping-1" }));
      const { result } = renderHook(
        () =>
          useOfflineActionQueue({
            householdId: "household-1",
            getCurrentHouseholdId: async () => "household-1",
            purchase,
            addAlert,
          }),
        {
          wrapper: Wrapper,
        },
      );
      const file = new File(["x"], "photo.jpg", { type: "image/jpeg" });

      await act(async () => {
        await result.current.queuePurchase(purchaseInput("s1"), file);
      });

      expect(storeSpy).toHaveBeenCalledTimes(1);
      const [storedActionId, storedFile] = storeSpy.mock.calls[0] ?? [];
      expect(storedFile).toBe(file);
      expect(readOfflineActionQueue()[0]?.id).toBe(storedActionId);
      storeSpy.mockRestore();
    });

    test("pendingImageFileを渡さない場合はstorePendingPurchaseImageを呼ばない", async () => {
      const storeSpy = spyOn(
        offlinePendingPurchaseImageModule,
        "storePendingPurchaseImage",
      ).mockResolvedValue(undefined);
      setOnline(false);
      const toastCalls: ToastCall[] = [];
      const { Wrapper } = makeWrapper(toastCalls);
      const purchase = mock(async () => ({ id: "created-item" }));
      const addAlert = mock(async () => ({ id: "shopping-1" }));
      const { result } = renderHook(
        () =>
          useOfflineActionQueue({
            householdId: "household-1",
            getCurrentHouseholdId: async () => "household-1",
            purchase,
            addAlert,
          }),
        {
          wrapper: Wrapper,
        },
      );

      await act(async () => {
        await result.current.queuePurchase(purchaseInput("s1"));
      });

      expect(storeSpy).not.toHaveBeenCalled();
      storeSpy.mockRestore();
    });

    test("リプレイ成功時にafterPurchaseReplayedがpurchaseの結果とactionIdで呼ばれる", async () => {
      setOnline(false);
      const toastCalls: ToastCall[] = [];
      const { Wrapper } = makeWrapper(toastCalls);
      const purchase = mock(async () => ({ id: "created-item" }));
      const addAlert = mock(async () => ({ id: "shopping-1" }));
      const afterPurchaseReplayed = mock(async () => {});
      const { result } = renderHook(
        () =>
          useOfflineActionQueue({
            householdId: "household-1",
            getCurrentHouseholdId: async () => "household-1",
            purchase,
            addAlert,
            afterPurchaseReplayed,
          }),
        { wrapper: Wrapper },
      );

      await act(async () => {
        await result.current.queuePurchase(purchaseInput("s1"));
      });
      const queuedId = result.current.queuedActions[0]?.id;
      expect(queuedId).toBeTruthy();

      setOnline(true);
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(afterPurchaseReplayed).toHaveBeenCalledTimes(1);
      expect(afterPurchaseReplayed).toHaveBeenCalledWith(
        { id: "created-item" },
        queuedId,
        purchaseInput("s1"),
      );
    });

    test("afterPurchaseReplayedが失敗しても、購入確定自体のリプレイ成功・キューからの除去は取り消されない", async () => {
      setOnline(false);
      const toastCalls: ToastCall[] = [];
      const { Wrapper } = makeWrapper(toastCalls);
      const purchase = mock(async () => ({ id: "created-item" }));
      const addAlert = mock(async () => ({ id: "shopping-1" }));
      const afterPurchaseReplayed = mock(async () => {
        throw new Error("upload failed");
      });
      const { result } = renderHook(
        () =>
          useOfflineActionQueue({
            householdId: "household-1",
            getCurrentHouseholdId: async () => "household-1",
            purchase,
            addAlert,
            afterPurchaseReplayed,
          }),
        { wrapper: Wrapper },
      );

      await act(async () => {
        await result.current.queuePurchase(purchaseInput("s1"));
      });

      setOnline(true);
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(afterPurchaseReplayed).toHaveBeenCalledTimes(1);
      expect(readOfflineActionQueue()).toHaveLength(0);
      await waitFor(() => {
        expect(toastCalls.some((c) => c.variant === "success")).toBe(true);
      });
    });

    test("discardQueuedActionで手動破棄すると、discardPendingPurchaseImageも同じidで呼ばれる", async () => {
      const discardSpy = spyOn(
        offlinePendingPurchaseImageModule,
        "discardPendingPurchaseImage",
      ).mockResolvedValue(undefined);
      setOnline(false);
      const toastCalls: ToastCall[] = [];
      const { Wrapper } = makeWrapper(toastCalls);
      const purchase = mock(async () => ({ id: "created-item" }));
      const addAlert = mock(async () => ({ id: "shopping-1" }));
      const { result } = renderHook(
        () =>
          useOfflineActionQueue({
            householdId: "household-1",
            getCurrentHouseholdId: async () => "household-1",
            purchase,
            addAlert,
          }),
        {
          wrapper: Wrapper,
        },
      );

      await act(async () => {
        await result.current.queuePurchase(purchaseInput("s1"));
      });
      const queuedId = result.current.queuedActions[0]?.id;
      expect(queuedId).toBeTruthy();

      act(() => {
        if (queuedId) result.current.discardQueuedAction(queuedId);
      });

      expect(discardSpy).toHaveBeenCalledWith(queuedId);
      discardSpy.mockRestore();
    });

    test("恒久的エラーで破棄されたアクションも、discardPendingPurchaseImageが同じidで呼ばれる", async () => {
      const discardSpy = spyOn(
        offlinePendingPurchaseImageModule,
        "discardPendingPurchaseImage",
      ).mockResolvedValue(undefined);
      setOnline(false);
      const toastCalls: ToastCall[] = [];
      const { Wrapper } = makeWrapper(toastCalls);
      const purchase = mock(async () => {
        throw new Error('null value in column "name" violates not-null constraint');
      });
      const addAlert = mock(async () => ({ id: "shopping-1" }));
      const { result } = renderHook(
        () =>
          useOfflineActionQueue({
            householdId: "household-1",
            getCurrentHouseholdId: async () => "household-1",
            purchase,
            addAlert,
          }),
        {
          wrapper: Wrapper,
        },
      );

      await act(async () => {
        await result.current.queuePurchase(purchaseInput("invalid"));
      });
      const queuedId = result.current.queuedActions[0]?.id;
      expect(queuedId).toBeTruthy();

      setOnline(true);
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(discardSpy).toHaveBeenCalledWith(queuedId);
      discardSpy.mockRestore();
    });
  });
  describe("onLine=true のまま積まれた操作の再送 (#1403)", () => {
    // 1 回目は弱電波で fetch が失敗し、2 回目以降は成功する purchase。
    const makeFlakyPurchase = () => {
      let calls = 0;
      return mock(async () => {
        calls += 1;
        if (calls === 1) throw new TypeError("Failed to fetch");
        return { id: "created-item" };
      });
    };

    const renderQueued = async () => {
      const toastCalls: ToastCall[] = [];
      const { Wrapper } = makeWrapper(toastCalls);
      const purchase = makeFlakyPurchase();
      const addAlert = mock(async () => ({ id: "shopping-1" }));
      const rendered = renderHook(
        () =>
          useOfflineActionQueue({
            householdId: "household-1",
            getCurrentHouseholdId: async () => "household-1",
            purchase,
            addAlert,
          }),
        { wrapper: Wrapper },
      );
      await act(async () => {
        await rendered.result.current.queuePurchase(purchaseInput("s1"));
      });
      expect(readOfflineActionQueue()).toHaveLength(1);
      return { ...rendered, purchase };
    };

    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };

    test("画面が visible に戻ったら再送する", async () => {
      const { purchase } = await renderQueued();
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await flushMicrotasks();
      });
      await waitFor(() => expect(readOfflineActionQueue()).toHaveLength(0));
      expect(purchase).toHaveBeenCalledTimes(2);
    });

    test("画面が hidden のときの visibilitychange では再送しない", async () => {
      const { purchase } = await renderQueued();
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      });
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await flushMicrotasks();
      });
      expect(purchase).toHaveBeenCalledTimes(1);
      expect(readOfflineActionQueue()).toHaveLength(1);
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
    });

    test("ウィンドウにフォーカスが戻ったら再送する", async () => {
      const { purchase } = await renderQueued();
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await flushMicrotasks();
      });
      await waitFor(() => expect(readOfflineActionQueue()).toHaveLength(0));
      expect(purchase).toHaveBeenCalledTimes(2);
    });

    test("画面を開いたままでも、一定時間後に自動で再送する（fake timers）", async () => {
      vi.useFakeTimers();
      try {
        const { purchase } = await renderQueued();
        await act(async () => {
          vi.advanceTimersByTime(OFFLINE_QUEUE_RETRY_BASE_MS - 1);
          await flushMicrotasks();
        });
        expect(purchase).toHaveBeenCalledTimes(1);
        await act(async () => {
          vi.advanceTimersByTime(1);
          await flushMicrotasks();
        });
        expect(purchase).toHaveBeenCalledTimes(2);
        expect(readOfflineActionQueue()).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });

    test("定期再送の途中でキューが空になったら、そのあとはタイマーを張り直さない（fake timers）", async () => {
      vi.useFakeTimers();
      try {
        const toastCalls: ToastCall[] = [];
        const { Wrapper } = makeWrapper(toastCalls);
        const purchase = makeFlakyPurchase();
        const addAlert = mock(async () => ({ id: "shopping-1" }));
        const getCurrentHouseholdId = mock(async () => "household-1");
        // 再送後の画像アップロード等が終わる前に、キューが空になって再レンダーされる状況。
        let finishAfterReplay: () => void = () => {};
        const afterPurchaseReplayed = mock(
          () =>
            new Promise<void>((resolve) => {
              finishAfterReplay = resolve;
            }),
        );
        const { result } = renderHook(
          () =>
            useOfflineActionQueue({
              householdId: "household-1",
              getCurrentHouseholdId,
              purchase,
              addAlert,
              afterPurchaseReplayed,
            }),
          { wrapper: Wrapper },
        );
        await act(async () => {
          await result.current.queuePurchase(purchaseInput("s1"));
        });
        expect(readOfflineActionQueue()).toHaveLength(1);

        await act(async () => {
          vi.advanceTimersByTime(OFFLINE_QUEUE_RETRY_BASE_MS);
          await flushMicrotasks();
        });
        expect(purchase).toHaveBeenCalledTimes(2);
        expect(readOfflineActionQueue()).toHaveLength(0);

        await act(async () => {
          finishAfterReplay();
          await flushMicrotasks();
        });
        const householdCallsAfterSync = getCurrentHouseholdId.mock.calls.length;
        await act(async () => {
          vi.advanceTimersByTime(OFFLINE_QUEUE_RETRY_MAX_MS * 2);
          await flushMicrotasks();
        });
        expect(getCurrentHouseholdId.mock.calls.length).toBe(householdCallsAfterSync);
      } finally {
        vi.useRealTimers();
      }
    });

    test("再送が失敗し続ける間は間隔を倍にし、上限で頭打ちにする（fake timers）", async () => {
      vi.useFakeTimers();
      try {
        const toastCalls: ToastCall[] = [];
        const { Wrapper } = makeWrapper(toastCalls);
        const purchase = mock(async () => {
          throw new TypeError("Failed to fetch");
        });
        const addAlert = mock(async () => ({ id: "shopping-1" }));
        const { result } = renderHook(
          () =>
            useOfflineActionQueue({
              householdId: "household-1",
              getCurrentHouseholdId: async () => "household-1",
              purchase,
              addAlert,
            }),
          { wrapper: Wrapper },
        );
        await act(async () => {
          await result.current.queuePurchase(purchaseInput("s1"));
        });
        expect(purchase).toHaveBeenCalledTimes(1);

        let expectedCalls = 1;
        let delay = OFFLINE_QUEUE_RETRY_BASE_MS;
        for (let attempt = 0; attempt < 6; attempt += 1) {
          await act(async () => {
            vi.advanceTimersByTime(delay - 1);
            await flushMicrotasks();
          });
          expect(purchase).toHaveBeenCalledTimes(expectedCalls);
          await act(async () => {
            vi.advanceTimersByTime(1);
            await flushMicrotasks();
          });
          expectedCalls += 1;
          expect(purchase).toHaveBeenCalledTimes(expectedCalls);
          delay = Math.min(delay * 2, OFFLINE_QUEUE_RETRY_MAX_MS);
        }
        expect(readOfflineActionQueue()).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("useOfflineActionQueue - 応答を待つ間に画面を離れた場合 (#1542)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setOnline(true);
  });

  const deferredAddAlert = () => {
    const rejects: ((error: Error) => void)[] = [];
    const addAlert = mock(
      () => new Promise<{ id: string }>((_resolve, reject) => rejects.push(reject)),
    );
    return { rejects, addAlert };
  };
  const render = (addAlert: (input: UpsertShoppingItemInput) => Promise<{ id: string }>) =>
    renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase: async () => ({ id: "item" }),
          addAlert,
        }),
      { wrapper: makeWrapper([]).Wrapper },
    );

  test("離れた後に通信が失敗しても、操作をすべて保存する", async () => {
    const { rejects, addAlert } = deferredAddAlert();
    const { result, unmount } = render(addAlert);
    const first = result.current.queueAddAlert(addAlertInput("item-1"));
    const second = result.current.queueAddAlert(addAlertInput("item-2"));
    unmount();
    rejects.forEach((reject) => reject(new TypeError("Failed to fetch")));

    expect(await first).toEqual({ status: "queued" });
    expect(await second).toEqual({ status: "queued" });
    expect(
      readOfflineActionQueue().map(({ payload }) => (payload as { name: string }).name),
    ).toEqual(["item-1", "item-2"]);
  });

  test("開き直した画面にも、離れた画面が保存した操作が出る", async () => {
    const { rejects, addAlert } = deferredAddAlert();
    const left = render(addAlert);
    const pending = left.result.current.queueAddAlert(addAlertInput("item-1"));
    left.unmount();
    const reopened = render(addAlert);
    expect(reopened.result.current.queueLength).toBe(0);
    await act(async () => {
      rejects[0]?.(new TypeError("Failed to fetch"));
      await pending;
    });
    expect(reopened.result.current.queueLength).toBe(1);
  });

  const renderQueue = (purchase: (input: PurchaseInput) => Promise<unknown>) =>
    renderHook(
      () =>
        useOfflineActionQueue({
          householdId: "household-1",
          getCurrentHouseholdId: async () => "household-1",
          purchase,
          addAlert: async () => ({}),
        }),
      { wrapper: makeWrapper([]).Wrapper },
    );

  test("同期中に破棄した分は送らない", async () => {
    setOnline(false);
    const sent: string[] = [];
    const first = Promise.withResolvers<void>();
    const { result } = renderQueue(async (input) => {
      sent.push(input.shoppingItemId);
      if (input.shoppingItemId === "A") await first.promise;
      return {};
    });
    await act(async () => {
      await result.current.queuePurchase(purchaseInput("A"));
      await result.current.queuePurchase(purchaseInput("B"));
      await result.current.queuePurchase(purchaseInput("C"));
    });
    setOnline(true);
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(sent).toEqual(["A"]));

    act(() => result.current.discardQueuedAction(result.current.queuedActions[1]!.id));
    await act(async () => first.resolve());

    await waitFor(() => expect(result.current.queueLength).toBe(0));
    expect(sent).toEqual(["A", "C"]);
  });

  test("別のタブが送信済みの分は送らず、表示からも消す", async () => {
    setOnline(false);
    const purchase = mock(async () => ({}));
    const { result } = renderQueue(purchase);
    await act(async () => {
      await result.current.queuePurchase(purchaseInput("A"));
    });
    window.localStorage.setItem("shopping.offlineActionQueue", "[]");

    setOnline(true);
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current.queueLength).toBe(0));
    expect(purchase).not.toHaveBeenCalled();
  });
});
