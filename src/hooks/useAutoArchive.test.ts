import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";
import { ToastContext, type ToastContextValue, type ToastOptions } from "@/lib/toast-context";

interface RpcResponse {
  data: unknown;
  error: unknown;
}

const rpcMock = mock((name: string, args?: unknown): Promise<RpcResponse> => {
  void name;
  void args;
  return Promise.resolve({ data: null, error: null });
});

mock.module("@/lib/supabase", () => ({
  supabase: { rpc: rpcMock },
}));

const { autoArchiveExpiredItems, undoAutoArchive, useAutoArchiveExpiredItems } =
  await import("./useAutoArchive");

beforeEach(() => {
  rpcMock.mockReset();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

describe("autoArchiveExpiredItems", () => {
  test("returns the exact IDs and server archive marker from the atomic RPC", async () => {
    rpcMock.mockResolvedValue({
      data: [
        { id: "item-1", archived_at: "2026-07-20T11:00:00.000Z" },
        { id: "item-2", archived_at: "2026-07-20T11:00:00.000Z" },
      ],
      error: null,
    });

    await expect(autoArchiveExpiredItems()).resolves.toEqual({
      ids: ["item-1", "item-2"],
      archivedAt: "2026-07-20T11:00:00.000Z",
    });
    expect(rpcMock).toHaveBeenCalledWith("auto_archive_expired_items");
  });

  test("returns null when no row still satisfies the server-side conditions", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });
    await expect(autoArchiveExpiredItems()).resolves.toBeNull();
  });

  test("propagates an RPC error", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: "failed" } });
    await expect(autoArchiveExpiredItems()).rejects.toMatchObject({ message: "failed" });
  });
});

describe("undoAutoArchive", () => {
  test("passes both IDs and the exact archive marker so later deletes are not restored", async () => {
    rpcMock.mockResolvedValue({ data: 2, error: null });
    const batch = {
      ids: ["item-1", "item-2"],
      archivedAt: "2026-07-20T11:00:00.000Z",
    };

    await expect(undoAutoArchive(batch)).resolves.toBe(2);
    expect(rpcMock).toHaveBeenCalledWith("undo_auto_archive", {
      p_item_ids: batch.ids,
      p_archived_at: batch.archivedAt,
    });
  });

  test("propagates an undo RPC error", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: "undo failed" } });
    await expect(
      undoAutoArchive({ ids: ["item-1"], archivedAt: "2026-07-20T11:00:00.000Z" }),
    ).rejects.toMatchObject({ message: "undo failed" });
  });
});

describe("useAutoArchiveExpiredItems", () => {
  interface ToastCall {
    message: string;
    variant: string | undefined;
    options: ToastOptions | undefined;
  }
  let toastCalls: ToastCall[] = [];
  let queryClient: QueryClient;
  let invalidateSpy: ReturnType<typeof mock>;

  const setOnline = (value: boolean) =>
    Object.defineProperty(navigator, "onLine", { configurable: true, value });

  const makeWrapper = () => {
    const toastValue: ToastContextValue = {
      toasts: [],
      toast: (message, variant, options) => {
        toastCalls.push({ message, variant, options });
        return "toast-id";
      },
      dismiss: () => {},
    };
    return ({ children }: { children: ReactNode }) =>
      createElement(
        I18nextProvider,
        { i18n },
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(ToastContext.Provider, { value: toastValue }, children),
        ),
      );
  };

  const archivedRows = [
    { id: "item-1", archived_at: "2026-07-20T11:00:00.000Z" },
    { id: "item-2", archived_at: "2026-07-20T11:00:00.000Z" },
  ];

  /** 非同期の run() を流しきる（RPC → invalidate → toast）。 */
  const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

  beforeEach(() => {
    toastCalls = [];
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    invalidateSpy = mock(() => Promise.resolve());
    queryClient.invalidateQueries = invalidateSpy as unknown as QueryClient["invalidateQueries"];
    setOnline(true);
  });

  test.each([null, undefined, 0])("does nothing when the setting is %p", async (days) => {
    renderHook(() => useAutoArchiveExpiredItems(days), { wrapper: makeWrapper() });
    await flush();
    expect(rpcMock).not.toHaveBeenCalled();
    expect(toastCalls).toHaveLength(0);
  });

  test("archives once, refreshes the item lists and shows a toast with an undo action", async () => {
    rpcMock.mockResolvedValue({ data: archivedRows, error: null });

    renderHook(() => useAutoArchiveExpiredItems(7), { wrapper: makeWrapper() });

    await waitFor(() => expect(toastCalls).toHaveLength(1));
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("auto_archive_expired_items");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["items"], refetchType: "all" });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["items", "deleted"],
      refetchType: "all",
    });
    expect(toastCalls[0]?.variant).toBe("default");
    expect(toastCalls[0]?.options?.action?.label).toBeTruthy();
  });

  test("shows no toast when nothing was archived", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });

    renderHook(() => useAutoArchiveExpiredItems(7), { wrapper: makeWrapper() });

    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    await flush();
    expect(toastCalls).toHaveLength(0);
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  test("swallows an archive error silently (no error toast)", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: "failed" } });

    renderHook(() => useAutoArchiveExpiredItems(7), { wrapper: makeWrapper() });

    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    await flush();
    expect(toastCalls).toHaveLength(0);
  });

  test("does not run again on re-render or when the setting changes after the first run", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });

    const { rerender } = renderHook(({ days }) => useAutoArchiveExpiredItems(days), {
      wrapper: makeWrapper(),
      initialProps: { days: 7 },
    });
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));

    rerender({ days: 7 });
    rerender({ days: 14 });
    await flush();
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  test("waits for the online event when offline, then runs", async () => {
    setOnline(false);
    rpcMock.mockResolvedValue({ data: archivedRows, error: null });

    renderHook(() => useAutoArchiveExpiredItems(7), { wrapper: makeWrapper() });
    await flush();
    expect(rpcMock).not.toHaveBeenCalled();

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => expect(toastCalls).toHaveLength(1));
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  test("stops waiting for the online event after unmount", async () => {
    setOnline(false);

    const { unmount } = renderHook(() => useAutoArchiveExpiredItems(7), {
      wrapper: makeWrapper(),
    });
    unmount();

    setOnline(true);
    window.dispatchEvent(new Event("online"));
    await flush();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  test("undo action restores the same batch and refreshes the lists again", async () => {
    rpcMock.mockImplementation((name: string) =>
      Promise.resolve(
        name === "auto_archive_expired_items"
          ? { data: archivedRows, error: null }
          : { data: 2, error: null },
      ),
    );

    renderHook(() => useAutoArchiveExpiredItems(7), { wrapper: makeWrapper() });
    await waitFor(() => expect(toastCalls).toHaveLength(1));
    invalidateSpy.mockClear();

    await act(async () => {
      toastCalls[0]?.options?.action?.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(rpcMock).toHaveBeenCalledWith("undo_auto_archive", {
      p_item_ids: ["item-1", "item-2"],
      p_archived_at: "2026-07-20T11:00:00.000Z",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["items"], refetchType: "all" });
    expect(toastCalls).toHaveLength(1);
  });

  test("undo failure shows an error toast", async () => {
    rpcMock.mockImplementation((name: string) =>
      Promise.resolve(
        name === "auto_archive_expired_items"
          ? { data: archivedRows, error: null }
          : { data: null, error: { message: "undo failed" } },
      ),
    );

    renderHook(() => useAutoArchiveExpiredItems(7), { wrapper: makeWrapper() });
    await waitFor(() => expect(toastCalls).toHaveLength(1));

    await act(async () => {
      toastCalls[0]?.options?.action?.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });

    await waitFor(() => expect(toastCalls).toHaveLength(2));
    expect(toastCalls[1]?.variant).toBe("error");
  });
});
