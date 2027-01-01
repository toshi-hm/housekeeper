import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { Store } from "@tanstack/store";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { useEffect, useState } from "react";

import * as FloorPlanEditorModule from "@/components/organisms/FloorPlanEditor";
import * as useFloorPlansModule from "@/hooks/useFloorPlans";
import * as useMasterDataModule from "@/hooks/useMasterData";
import i18n from "@/lib/i18n";
import { FloorPlanConflictError, OfflineError } from "@/lib/requireOnline";
import { ToastContext } from "@/lib/toast-context";
import type { StorageLocation } from "@/types/item";

// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { routerContext } from "../../node_modules/@tanstack/react-router/dist/esm/routerContext.js";
import { FloorPlanEditorPage, Route } from "./_auth.locations.$locationId.edit";

const stubRouter = {
  navigate: () => Promise.resolve(),
  buildLocation: () => ({ href: "/" }),
  history: { createHref: (href: string) => href, block: () => () => {} },
  isServer: false,
  options: { defaultStructuralSharing: true },
  stores: { __store: new Store({ matches: [] }) },
  state: { location: { href: "/", pathname: "/" }, matches: [], pendingMatches: [] },
} as unknown as Parameters<typeof routerContext.Provider>[0]["value"];

const baseLocation: StorageLocation = {
  id: "loc-1",
  user_id: "test-user-id",
  name: "冷蔵庫",
  photo_path: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("FloorPlanEditorPage — オフライン保存(#1007)", () => {
  let paramsSpy: ReturnType<typeof spyOn>;
  let locationsSpy: ReturnType<typeof spyOn>;
  let floorPlanSpy: ReturnType<typeof spyOn>;
  let markersSpy: ReturnType<typeof spyOn>;
  let saveMarkerSpy: ReturnType<typeof spyOn>;
  let saveFloorPlanSpy: ReturnType<typeof spyOn>;
  let editorSpy: ReturnType<typeof spyOn>;
  let toastMock: ReturnType<typeof mock>;

  beforeEach(() => {
    paramsSpy = spyOn(Route, "useParams").mockReturnValue({
      locationId: "loc-1",
    } as ReturnType<typeof Route.useParams>);
    locationsSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [baseLocation],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    floorPlanSpy = spyOn(useFloorPlansModule, "useFloorPlan").mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      refetch: () => Promise.resolve(),
    } as unknown as ReturnType<typeof useFloorPlansModule.useFloorPlan>);
    markersSpy = spyOn(useFloorPlansModule, "useFloorPlanStorageLocationMarkers").mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useFloorPlansModule.useFloorPlanStorageLocationMarkers>);
    saveMarkerSpy = spyOn(
      useFloorPlansModule,
      "useUpsertFloorPlanStorageLocationMarker",
    ).mockReturnValue({
      mutate: () => undefined,
      isPending: false,
    } as unknown as ReturnType<typeof useFloorPlansModule.useUpsertFloorPlanStorageLocationMarker>);

    toastMock = mock(() => "toast-id");

    // The canvas-based editor itself is covered by FloorPlanEditor.test.tsx.
    // Here it's stubbed to immediately invoke onSave, so this test exercises
    // only the parent's onError wiring for the save mutation.
    const StubFloorPlanEditor = ({ onSave }: { onSave: (document: unknown) => void }) => {
      onSave({});
      return null;
    };
    editorSpy = spyOn(FloorPlanEditorModule, "FloorPlanEditor").mockImplementation(
      StubFloorPlanEditor as unknown as typeof FloorPlanEditorModule.FloorPlanEditor,
    );
  });

  afterEach(() => {
    paramsSpy.mockRestore();
    locationsSpy.mockRestore();
    floorPlanSpy.mockRestore();
    markersSpy.mockRestore();
    saveMarkerSpy.mockRestore();
    saveFloorPlanSpy.mockRestore();
    editorSpy.mockRestore();
    cleanup();
  });

  const renderPage = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<FloorPlanEditorPage />, {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <ToastContext.Provider value={{ toasts: [], toast: toastMock, dismiss: () => {} }}>
            <routerContext.Provider value={stubRouter}>{children}</routerContext.Provider>
          </ToastContext.Provider>
        </QueryClientProvider>
      ),
    });
  };

  it("オフラインで間取り保存が失敗した場合、汎用エラーではなくofflineErrorトーストを表示する", () => {
    saveFloorPlanSpy = spyOn(useFloorPlansModule, "useUpsertFloorPlan").mockReturnValue({
      mutate: (_input: unknown, options: { onError?: (error: unknown) => void }) => {
        options.onError?.(new OfflineError());
      },
      isPending: false,
    } as unknown as ReturnType<typeof useFloorPlansModule.useUpsertFloorPlan>);

    renderPage();

    expect(toastMock).toHaveBeenCalledWith(expect.any(String), "error");
    // 具体的な文言はi18nキーに依存するが、少なくとも「不明なエラー」用の
    // 汎用フォールバックとは異なるメッセージであるべき(#1007)。
    const [message] = toastMock.mock.calls[0] as [string, string];
    expect(message.toLowerCase()).not.toBe("unknownerror");
  });

  it("描いている間にほかの端末で保存されても、編集中の内容と版を保つ (#1553)", async () => {
    const plan = (revision: number) => ({ id: "plan-1", name: "間取り", revision, document: {} });
    let data = plan(1);
    const latest = plan(3);
    floorPlanSpy.mockImplementation(() => ({
      data,
      isLoading: false,
      isError: false,
      refetch: () => Promise.resolve({ data: latest, isSuccess: true }),
    }));
    const saved: unknown[] = [];
    saveFloorPlanSpy = spyOn(useFloorPlansModule, "useUpsertFloorPlan").mockReturnValue({
      mutate: (input: { revision?: number }, options: { onError?: (error: unknown) => void }) => {
        saved.push(input.revision);
        options.onError?.(new FloorPlanConflictError());
      },
      isPending: false,
    } as unknown as ReturnType<typeof useFloorPlansModule.useUpsertFloorPlan>);
    editorSpy.mockImplementation((({
      onSave,
      onDirtyChange,
    }: {
      onSave: (document: unknown) => void;
      onDirtyChange: (dirty: boolean) => void;
    }) => {
      const [drawn, setDrawn] = useState(false);
      useEffect(() => onDirtyChange(drawn), [drawn, onDirtyChange]);
      return (
        <>
          <button onClick={() => setDrawn(true)}>draw</button>
          <button onClick={() => onSave({})}>{drawn ? "save drawn" : "save"}</button>
        </>
      );
    }) as unknown as typeof FloorPlanEditorModule.FloorPlanEditor);

    const { getByText, rerender } = renderPage();
    // 描く前なら、新しい版に差し替わる。
    data = plan(2);
    rerender(<FloorPlanEditorPage />);
    fireEvent.click(getByText("draw"));
    data = latest;
    rerender(<FloorPlanEditorPage />);
    fireEvent.click(getByText("save drawn"));
    expect(saved).toEqual([2]);

    // 競合の案内から読み直したときだけ、最新の版になる。
    const options = toastMock.mock.calls[0]?.[2] as { action: { onClick: () => void } };
    await act(async () => options.action.onClick());
    fireEvent.click(getByText("save"));
    expect(saved).toEqual([2, 3]);
  });

  describe("描きかけの間取りがあるときに画面を離れる", () => {
    const openEditor = async () => {
      floorPlanSpy.mockReturnValue({
        data: { id: "plan-1", name: "間取り", revision: 1, document: {} },
        isLoading: false,
        isError: false,
      });
      saveFloorPlanSpy = spyOn(useFloorPlansModule, "useUpsertFloorPlan").mockReturnValue({
        mutate: (_input: unknown, options: { onSuccess?: () => void }) => options.onSuccess?.(),
        isPending: false,
      } as unknown as ReturnType<typeof useFloorPlansModule.useUpsertFloorPlan>);
      editorSpy.mockImplementation((({
        onSave,
        onDirtyChange,
      }: {
        onSave: (document: unknown) => void;
        onDirtyChange: (dirty: boolean) => void;
      }) => (
        <>
          <button onClick={() => onDirtyChange(true)}>draw</button>
          <button onClick={() => onSave({})}>save</button>
        </>
      )) as unknown as typeof FloorPlanEditorModule.FloorPlanEditor);
      const root = createRootRoute();
      const routeTree = root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/", component: FloorPlanEditorPage }),
        createRoute({
          getParentRoute: () => root,
          path: "/locations/$locationId",
          component: () => <p>location page</p>,
        }),
      ]);
      const router = createRouter({ routeTree, history: createMemoryHistory() });
      const view = render(
        <QueryClientProvider client={new QueryClient()}>
          <ToastContext.Provider value={{ toasts: [], toast: toastMock, dismiss: () => {} }}>
            <RouterProvider router={router as never} />
          </ToastContext.Provider>
        </QueryClientProvider>,
      );
      await view.findByText("draw");
      return view;
    };
    const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));

    it("確認してから離れる。やめれば編集に戻る", async () => {
      const view = await openEditor();
      await click(view.getByText("draw"));
      await click(view.getByRole("button", { name: i18n.t("common:back") }));
      const dialog = await view.findByRole("alertdialog");
      expect(dialog.textContent).toContain(i18n.t("common:mapDiscardMessage"));
      await click(view.getByRole("button", { name: i18n.t("common:cancel") }));
      expect(view.queryByRole("alertdialog")).toBeNull();
      expect(view.getByText("draw")).toBeDefined();

      await click(view.getByRole("button", { name: i18n.t("common:back") }));
      await click(await view.findByRole("button", { name: i18n.t("common:mapDiscardConfirm") }));
      await view.findByText("location page");
    });

    it("描いていないとき、保存したときは確認しない", async () => {
      const untouched = await openEditor();
      await click(untouched.getByRole("button", { name: i18n.t("common:back") }));
      await untouched.findByText("location page");
      cleanup();

      const saved = await openEditor();
      await click(saved.getByText("draw"));
      await click(saved.getByText("save"));
      await saved.findByText("location page");
    });
  });

  it("読み込み済みなら、再取得に失敗しても編集画面を残す (#1593)", () => {
    const query = { data: { id: "plan-1", name: "間取り", revision: 1, document: {} } };
    floorPlanSpy.mockReturnValue({
      ...query,
      isLoading: false,
      isError: true,
      isLoadingError: false,
    });
    saveFloorPlanSpy = spyOn(useFloorPlansModule, "useUpsertFloorPlan").mockReturnValue({
      mutate: () => {},
      isPending: false,
    } as unknown as ReturnType<typeof useFloorPlansModule.useUpsertFloorPlan>);
    editorSpy.mockImplementation((() => (
      <p>editor</p>
    )) as unknown as typeof FloorPlanEditorModule.FloorPlanEditor);

    const { getByText, queryByRole } = renderPage();

    expect(getByText("editor")).toBeDefined();
    expect(queryByRole("alert")).toBeNull();
  });

  it("初回の読み込みに失敗したら、再試行と戻るを出す (#1593)", () => {
    const refetch = mock(() => Promise.resolve());
    const refetchLocations = mock(() => Promise.resolve());
    locationsSpy.mockReturnValue({ data: [baseLocation], refetch: refetchLocations });
    floorPlanSpy.mockReturnValue({
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch,
    });
    saveFloorPlanSpy = spyOn(useFloorPlansModule, "useUpsertFloorPlan").mockReturnValue({
      mutate: () => {},
      isPending: false,
    } as unknown as ReturnType<typeof useFloorPlansModule.useUpsertFloorPlan>);

    const { getByRole } = renderPage();
    expect(getByRole("button", { name: i18n.t("common:back") })).toBeDefined();
    fireEvent.click(getByRole("button", { name: i18n.t("common:retry") }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetchLocations).toHaveBeenCalledTimes(1);
  });
});
