import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Store } from "@tanstack/store";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";

import * as useFloorPlansModule from "@/hooks/useFloorPlans";
import * as useItemsModule from "@/hooks/useItems";
import * as useMasterDataModule from "@/hooks/useMasterData";
import type { Item, StorageLocation } from "@/types/item";

// Import routerContext via relative path (not in public package exports) to provide
// a minimal router stub so that useNavigate/Link inside MapPage don't throw.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { routerContext } from "../../node_modules/@tanstack/react-router/dist/esm/routerContext.js";
import { MapPage } from "./_auth.map";

const stubRouter = {
  navigate: () => Promise.resolve(),
  buildLocation: () => ({ href: "/" }),
  isServer: false,
  options: { defaultStructuralSharing: true },
  stores: { __store: new Store({ matches: [] }) },
  state: { location: { href: "/", pathname: "/" }, matches: [], pendingMatches: [] },
} as unknown as Parameters<typeof routerContext.Provider>[0]["value"];

// A fuller router stub for cases that render a real <Link> (e.g. an item row
// linking to /locations/$locationId) — <Link> reads history/buildLocation/
// stores.location, none of which the minimal stubRouter above provides.
const fakeLocationState = {
  href: "/",
  pathname: "/",
  search: {},
  searchStr: "",
  hash: "",
  state: {},
};
const stubRouterWithLink = {
  ...stubRouter,
  basepath: "",
  protocolAllowlist: ["http:", "https:"],
  history: { createHref: (href: string) => href },
  buildLocation: () => ({
    href: "/locations/loc-missing",
    publicHref: "/locations/loc-missing",
    pathname: "/locations/loc-missing",
    search: {},
    searchStr: "",
    hash: "",
    state: {},
    external: false,
  }),
  stores: { __store: new Store({ matches: [] }), location: new Store(fakeLocationState) },
  state: { location: fakeLocationState, matches: [], pendingMatches: [] },
} as unknown as Parameters<typeof routerContext.Provider>[0]["value"];

const Wrapper = ({ children }: { children: React.ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <routerContext.Provider value={stubRouter}>{children}</routerContext.Provider>
    </QueryClientProvider>
  );
};

const LinkWrapper = ({ children }: { children: React.ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <routerContext.Provider value={stubRouterWithLink}>{children}</routerContext.Provider>
    </QueryClientProvider>
  );
};

const baseLocation: StorageLocation = {
  id: "loc-1",
  user_id: "test-user-id",
  name: "冷蔵庫",
  photo_path: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const baseItem: Item = {
  id: "item-1",
  user_id: "test-user-id",
  name: "牛乳",
  storage_location_id: "loc-missing",
  units: 1,
  content_amount: 1,
  content_unit: "本",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const renderPage = () => render(<MapPage />, { wrapper: Wrapper as React.ComponentType });

describe("MapPage", () => {
  let locationsSpy: ReturnType<typeof spyOn>;
  let itemsSpy: ReturnType<typeof spyOn>;
  let floorPlanSpy: ReturnType<typeof spyOn>;
  let markersSpy: ReturnType<typeof spyOn>;
  let placementsSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    locationsSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [baseLocation],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    itemsSpy = spyOn(useItemsModule, "useItems").mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useItemsModule.useItems>);

    floorPlanSpy = spyOn(useFloorPlansModule, "useFloorPlan").mockReturnValue({
      data: undefined,
      isLoading: false,
    } as ReturnType<typeof useFloorPlansModule.useFloorPlan>);

    markersSpy = spyOn(useFloorPlansModule, "useFloorPlanStorageLocationMarkers").mockReturnValue({
      data: [],
      isLoading: false,
    } as ReturnType<typeof useFloorPlansModule.useFloorPlanStorageLocationMarkers>);

    placementsSpy = spyOn(useFloorPlansModule, "useFloorPlanPlacements").mockReturnValue({
      data: [],
      isLoading: false,
    } as ReturnType<typeof useFloorPlansModule.useFloorPlanPlacements>);
  });

  afterEach(() => {
    locationsSpy.mockRestore();
    itemsSpy.mockRestore();
    floorPlanSpy.mockRestore();
    markersSpy.mockRestore();
    placementsSpy.mockRestore();
    cleanup();
  });

  it("保管場所が0件のとき、保管場所作成へ誘導するEmptyStateを表示する(#916)", () => {
    locationsSpy.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    const { getByRole, getByText, queryByText } = renderPage();

    expect(
      getByText(/mapNoLocationsTitle|保管場所がまだありません|No storage locations yet/),
    ).toBeDefined();
    expect(
      getByRole("button", {
        name: /mapCreateLocationCta|保管場所を作成する|Create a storage location/,
      }),
    ).toBeDefined();
    // The "no shared floor plan" fallback text belongs to the has-locations
    // branch and should not also render here.
    expect(
      queryByText(
        /mapNoSharedFloorPlan|共通の2D間取りがまだありません|No shared 2D floor plan yet/,
      ),
    ).toBeNull();
  });

  it("保管場所が存在するとき、EmptyStateの代わりに間取りセクションを表示する", () => {
    const { queryByRole, getByText } = renderPage();

    expect(
      queryByRole("button", {
        name: /mapCreateLocationCta|保管場所を作成する|Create a storage location/,
      }),
    ).toBeNull();
    expect(
      getByText(/mapNoSharedFloorPlan|共通の2D間取りがまだありません|No shared 2D floor plan yet/),
    ).toBeDefined();
  });

  it("間取りデータ取得中は「未登録」を誤表示せずローディング表示にする(#989)", () => {
    floorPlanSpy.mockReturnValue({
      data: undefined,
      isLoading: true,
    } as ReturnType<typeof useFloorPlansModule.useFloorPlan>);

    const { queryByText, getAllByRole } = renderPage();

    expect(
      queryByText(
        /mapNoSharedFloorPlan|共通の2D間取りがまだありません|No shared 2D floor plan yet/,
      ),
    ).toBeNull();
    expect(getAllByRole("status").length).toBeGreaterThan(0);
  });

  it("間取りの取得に失敗したときは「未登録」ではなくエラーと再試行を表示する(#1232)", () => {
    const refetch = mock(() => Promise.resolve());
    floorPlanSpy.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch,
    } as unknown as ReturnType<typeof useFloorPlansModule.useFloorPlan>);

    const { getByRole, queryByText } = renderPage();

    expect(getByRole("alert")).toBeDefined();
    expect(
      queryByText(
        /mapNoSharedFloorPlan|共通の2D間取りがまだありません|No shared 2D floor plan yet/,
      ),
    ).toBeNull();
    fireEvent.click(getByRole("button", { name: /retry|再試行|Retry/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("保管場所の取得に失敗したときは「保管場所を作成」を誘導せずエラーを表示する(#1232)", () => {
    locationsSpy.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch: mock(() => Promise.resolve()),
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    const { getByRole, queryByRole } = renderPage();

    expect(getByRole("alert")).toBeDefined();
    expect(
      queryByRole("button", {
        name: /mapCreateLocationCta|保管場所を作成する|Create a storage location/,
      }),
    ).toBeNull();
  });

  it("保管場所IDが解決できないとき、アイテム名はそのまま表示しつつ保管場所名だけ「不明な保管場所」にする(#999)", () => {
    itemsSpy.mockReturnValue({
      data: [baseItem],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { getByText, queryByText } = render(<MapPage />, {
      wrapper: LinkWrapper as React.ComponentType,
    });

    // The item itself resolved fine — its own name must render as-is, not a
    // fallback for an unresolved item/marker.
    expect(getByText("牛乳")).toBeDefined();
    // Only the storage LOCATION reference failed to resolve (dangling
    // storage_location_id), so the subtitle must use the location fallback
    // label, not the item fallback label ("不明な在庫" / "Unknown item").
    expect(
      getByText(/mapUnknownStorageLocation|不明な保管場所|Unknown storage location/),
    ).toBeDefined();
    expect(queryByText(/不明な在庫|Unknown item/)).toBeNull();
  });
});
