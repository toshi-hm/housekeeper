import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import React from "react";

import * as MultiTagSelectModule from "@/components/molecules/MultiTagSelect";
import * as ItemFormModule from "@/components/organisms/ItemForm";
import * as useItemLotsModule from "@/hooks/useItemLots";
import * as useItemsModule from "@/hooks/useItems";
import * as useTagsModule from "@/hooks/useTags";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { Item, ItemFormValues, ItemLot } from "@/types/item";

// ItemForm/MultiTagSelect pull in barcode scanning, image upload and
// master-data hooks irrelevant to the tests below, so they are replaced with
// lightweight stubs, same approach (and same leak-avoidance rationale via
// spyOn + mockRestore) as NewItemPage.test.tsx.
const submittedFormValues: ItemFormValues = {
  name: "テスト商品",
  units: 3,
  content_amount: 1,
  content_unit: "個",
};

const StubItemForm = ({
  onSubmit,
  extraFields,
}: {
  onSubmit: (values: ItemFormValues) => void;
  extraFields?: React.ReactNode;
}) => (
  <div>
    {extraFields}
    <button type="button" data-testid="submit-form" onClick={() => onSubmit(submittedFormValues)}>
      submit
    </button>
  </div>
);

const StubMultiTagSelect = () => <div data-testid="tag-select" />;

let itemFormSpy: ReturnType<typeof spyOn>;
let multiTagSelectSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  itemFormSpy = spyOn(ItemFormModule, "ItemForm").mockImplementation(
    StubItemForm as unknown as typeof ItemFormModule.ItemForm,
  );
  multiTagSelectSpy = spyOn(MultiTagSelectModule, "MultiTagSelect").mockImplementation(
    StubMultiTagSelect as unknown as typeof MultiTagSelectModule.MultiTagSelect,
  );
});

afterEach(() => {
  itemFormSpy.mockRestore();
  multiTagSelectSpy.mockRestore();
  cleanup();
});

// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { routerContext } from "../../../node_modules/@tanstack/react-router/dist/esm/routerContext.js";
import { EditItemPage } from "./EditItemPage";

const stubRouter = {
  navigate: () => Promise.resolve(),
  buildLocation: () => ({ href: "/" }),
  isServer: false,
  options: {},
  state: { location: { href: "/", pathname: "/" }, matches: [], pendingMatches: [] },
} as unknown as Parameters<typeof routerContext.Provider>[0]["value"];

const stubToast: ToastContextValue = { toasts: [], toast: () => {}, dismiss: () => {} };

const Wrapper = ({ children }: { children: React.ReactNode }) => {
  const [client] = React.useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <routerContext.Provider value={stubRouter}>
        <ToastContext.Provider value={stubToast}>{children}</ToastContext.Provider>
      </routerContext.Provider>
    </QueryClientProvider>
  );
};

const baseItem: Item = {
  id: "item-1",
  user_id: "user-1",
  name: "テスト商品",
  units: 0,
  content_amount: 1,
  content_unit: "個",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const baseLot: ItemLot = {
  id: "lot-1",
  user_id: "user-1",
  item_id: "item-1",
  units: 2,
  opened_remaining: null,
  purchase_date: null,
  expiry_date: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

// #824: an item whose lots were all fully consumed (item_lots empty,
// items.units = 0) must not have `units` written straight onto `items` when
// re-entered as stock via the edit form — that desyncs it from the lot-based
// consume flow (the consume page and syncItemAggregate only ever look at
// item_lots). It must create a backing lot instead.
describe("EditItemPage - backing a lot-less item's units increase with a real lot (#824)", () => {
  let itemSpy: ReturnType<typeof spyOn>;
  let lotsSpy: ReturnType<typeof spyOn>;
  let tagsSpy: ReturnType<typeof spyOn>;
  let itemTagIdsSpy: ReturnType<typeof spyOn>;
  let setItemTagsSpy: ReturnType<typeof spyOn>;
  let updateItemMutateAsync: ReturnType<typeof mock>;
  let updateLotMutateAsync: ReturnType<typeof mock>;
  let createLotMutateAsync: ReturnType<typeof mock>;

  beforeEach(() => {
    tagsSpy = spyOn(useTagsModule, "useTags").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useTagsModule.useTags>);
    itemTagIdsSpy = spyOn(useTagsModule, "useItemTagIds").mockReturnValue({
      data: [],
      isSuccess: true,
    } as unknown as ReturnType<typeof useTagsModule.useItemTagIds>);
    setItemTagsSpy = spyOn(useTagsModule, "setItemTags").mockResolvedValue(undefined);
    spyOn(useTagsModule, "useCreateTag").mockReturnValue({
      mutateAsync: async () => ({}),
    } as unknown as ReturnType<typeof useTagsModule.useCreateTag>);

    updateItemMutateAsync = mock(async () => baseItem);
    spyOn(useItemsModule, "useUpdateItem").mockReturnValue({
      mutateAsync: updateItemMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useItemsModule.useUpdateItem>);

    updateLotMutateAsync = mock(async () => baseLot);
    spyOn(useItemLotsModule, "useUpdateLot").mockReturnValue({
      mutateAsync: updateLotMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useUpdateLot>);

    createLotMutateAsync = mock(async () => baseLot);
    spyOn(useItemLotsModule, "useCreateLot").mockReturnValue({
      mutateAsync: createLotMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useCreateLot>);
  });

  afterEach(() => {
    itemSpy.mockRestore();
    lotsSpy.mockRestore();
    tagsSpy.mockRestore();
    itemTagIdsSpy.mockRestore();
    setItemTagsSpy.mockRestore();
  });

  it("creates a backing lot instead of writing units straight onto items when the item has zero lots", async () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { getByTestId } = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });
    fireEvent.click(getByTestId("submit-form"));

    await waitFor(() => expect(createLotMutateAsync).toHaveBeenCalled());

    expect(createLotMutateAsync).toHaveBeenCalledWith({
      itemId: "item-1",
      values: {
        units: 3,
        opened_remaining: null,
        unit_price: null,
        purchase_date: null,
        expiry_date: null,
        store_name: null,
      },
    });
    expect(updateLotMutateAsync).not.toHaveBeenCalled();

    // The direct items update must not smuggle lot-only fields (units etc.)
    // onto items — syncItemAggregate (run inside useCreateLot) is the only
    // thing allowed to set items.units once a lot exists.
    const itemUpdatePayload = updateItemMutateAsync.mock.calls[0]?.[0];
    expect(itemUpdatePayload).not.toHaveProperty("units");
    expect(itemUpdatePayload).not.toHaveProperty("opened_remaining");
    expect(itemUpdatePayload).not.toHaveProperty("purchase_date");
    expect(itemUpdatePayload).not.toHaveProperty("expiry_date");
    expect(itemUpdatePayload).not.toHaveProperty("store_name");
  });

  it("開封後の使用日数と写真上の位置をフォームへ渡す（保存で消えるのを防ぐ）", () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: { ...baseItem, days_use_after_opening: 30, pin_x: 0.4, pin_y: 0.6 },
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [baseLot],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });

    const props = itemFormSpy.mock.calls.at(-1)?.[0] as { defaultValues: Partial<ItemFormValues> };
    expect(props.defaultValues).toMatchObject({
      days_use_after_opening: 30,
      pin_x: 0.4,
      pin_y: 0.6,
    });
  });

  it("使い切った古いロットではなく、在庫の残っているロットを開く", async () => {
    const usedUp = { ...baseLot, id: "lot-old", units: 0, expiry_date: "2026-10-01" };
    const inStock = { ...baseLot, id: "lot-new", units: 2, expiry_date: "2027-01-10" };
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [usedUp, inStock],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { container, getByTestId, rerender } = render(<EditItemPage itemId="item-1" />, {
      wrapper: Wrapper,
    });
    const select = container.querySelector<HTMLSelectElement>("#lot-select");
    expect(select?.value).toBe("lot-new");
    const props = itemFormSpy.mock.calls.at(-1)?.[0] as { defaultValues: Partial<ItemFormValues> };
    expect(props.defaultValues).toMatchObject({ units: 2, expiry_date: "2027-01-10" });

    // 編集中に期限の近いロットが増えても、開いているロットは変わらない
    lotsSpy.mockReturnValue({
      data: [usedUp, inStock, { ...inStock, id: "lot-sooner", expiry_date: "2026-12-30" }],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
    rerender(<EditItemPage itemId="item-1" />);
    expect(select?.value).toBe("lot-new");

    fireEvent.click(getByTestId("submit-form"));
    await waitFor(() => expect(updateLotMutateAsync).toHaveBeenCalled());
    expect(updateLotMutateAsync.mock.calls[0]?.[0]).toMatchObject({ lotId: "lot-new" });
  });

  const openWithLot = (lot: ItemLot) => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [lot],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
    const page = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });
    // 編集中に、ほかの端末が 1 個使った
    lotsSpy.mockReturnValue({
      data: [{ ...lot, units: lot.units - 1 }],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
    page.rerender(<EditItemPage itemId="item-1" />);
    fireEvent.click(page.getByTestId("submit-form"));
  };

  it("数量を変えずに保存すると、編集中に別の端末で減った在庫を書き戻さない", async () => {
    openWithLot({ ...baseLot, units: submittedFormValues.units });
    await waitFor(() => expect(updateLotMutateAsync).toHaveBeenCalled());
    const input = updateLotMutateAsync.mock.calls[0]?.[0];
    expect(input.values).not.toHaveProperty("units");
    expect(input.values).not.toHaveProperty("opened_remaining");
    expect(input.expected).toBeUndefined();
  });

  it("入力済みの購入日を消したときだけ、アイテム側の購入日も消すよう伝える (#1526)", async () => {
    openWithLot({ ...baseLot, purchase_date: "2026-12-01" });
    await waitFor(() => expect(updateLotMutateAsync).toHaveBeenCalled());
    expect(updateLotMutateAsync.mock.calls[0]?.[0]).toMatchObject({
      values: { purchase_date: null },
      clearPurchaseDate: true,
    });
  });

  it("数量を変えた場合は、再取得後の値ではなく画面に出した値と照合する", async () => {
    openWithLot({ ...baseLot, units: 5 });
    await waitFor(() => expect(updateLotMutateAsync).toHaveBeenCalled());
    expect(updateLotMutateAsync.mock.calls[0]?.[0]).toMatchObject({
      values: { units: 3 },
      expected: { units: 5, opened_remaining: null },
    });
  });

  it("ロット取得中は編集フォームを表示せず、保存による重複ロット作成を防ぐ (#1229)", () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { queryByTestId } = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });

    expect(queryByTestId("submit-form")).toBeNull();
    expect(createLotMutateAsync).not.toHaveBeenCalled();
  });

  it("アイテム取得に失敗したときは「見つかりません」ではなくエラーと再試行を表示する (#1243)", () => {
    const refetch = mock(() => Promise.resolve());
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch,
    } as unknown as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { getByRole, queryByText } = render(<EditItemPage itemId="item-1" />, {
      wrapper: Wrapper,
    });

    expect(getByRole("alert")).toBeTruthy();
    expect(queryByText(/^itemNotFound$|^アイテムが見つかりません$|^Item not found$/)).toBeNull();
    fireEvent.click(getByRole("button", { name: /^retry$|再試行|^Retry$/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("ロット取得に失敗したときはフォームを出さずエラーと再試行を表示する (#1229)", () => {
    const refetch = mock(() => Promise.resolve());
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch,
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { getByRole, queryByTestId } = render(<EditItemPage itemId="item-1" />, {
      wrapper: Wrapper,
    });

    expect(queryByTestId("submit-form")).toBeNull();
    expect(getByRole("alert")).toBeTruthy();
    fireEvent.click(getByRole("button", { name: /^retry$|再試行|^Retry$/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("取得済みのロットがあれば、裏での再取得に失敗してもフォームを残す (#1558)", () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [],
      isLoading: false,
      isError: true,
      isLoadingError: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { getByTestId } = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });

    expect(getByTestId("submit-form")).toBeTruthy();
  });

  it("既存タグの取得が未完了のときは setItemTags を呼ばない（タグ全消し防止, #1201）", async () => {
    itemTagIdsSpy.mockReturnValue({
      data: undefined,
      isSuccess: false,
    } as unknown as ReturnType<typeof useTagsModule.useItemTagIds>);
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { getByTestId } = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });
    fireEvent.click(getByTestId("submit-form"));

    await waitFor(() => expect(updateItemMutateAsync).toHaveBeenCalled());
    await waitFor(() => expect(createLotMutateAsync).toHaveBeenCalled());
    expect(setItemTagsSpy).not.toHaveBeenCalled();
  });

  it("既存タグの取得が完了していれば setItemTags を呼ぶ", async () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { getByTestId } = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });
    fireEvent.click(getByTestId("submit-form"));

    await waitFor(() => expect(setItemTagsSpy).toHaveBeenCalledWith("item-1", []));
  });

  it("保存後にタグのキャッシュ(item-tags-of-item)を無効化する (#1250)", async () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
    const invalidateSpy = spyOn(QueryClient.prototype, "invalidateQueries").mockResolvedValue(
      undefined,
    );

    const { getByTestId } = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });
    fireEvent.click(getByTestId("submit-form"));

    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["item-tags-of-item"] }),
    );
    invalidateSpy.mockRestore();
  });

  it("updates the existing lot (not creates a new one) when the item already has a lot", async () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: { ...baseItem, units: 2 },
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [baseLot],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);

    const { getByTestId } = render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });
    fireEvent.click(getByTestId("submit-form"));

    await waitFor(() => expect(updateLotMutateAsync).toHaveBeenCalled());

    expect(createLotMutateAsync).not.toHaveBeenCalled();
    expect(updateLotMutateAsync).toHaveBeenCalledWith({
      lotId: "lot-1",
      itemId: "item-1",
      values: {
        units: 3,
        opened_remaining: null,
        unit_price: null,
        purchase_date: null,
        expiry_date: null,
        store_name: null,
      },
      expected: { units: 2, opened_remaining: null },
      clearPurchaseDate: false,
    });
  });
});

// #929 セルフレビュー: 編集画面が defaultValues に渡し忘れたフィールドは、
// ItemForm 側で null に初期化されて保存時に既存値を消してしまう。
describe("EditItemPage - defaultValues に種別と期限種別を引き継ぐ", () => {
  let itemSpy: ReturnType<typeof spyOn>;
  let lotsSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    spyOn(useTagsModule, "useTags").mockReturnValue({ data: [] } as unknown as ReturnType<
      typeof useTagsModule.useTags
    >);
    spyOn(useTagsModule, "useItemTagIds").mockReturnValue({
      data: [],
      isSuccess: true,
    } as unknown as ReturnType<typeof useTagsModule.useItemTagIds>);
    spyOn(useTagsModule, "useCreateTag").mockReturnValue({
      mutateAsync: async () => ({}),
    } as unknown as ReturnType<typeof useTagsModule.useCreateTag>);
    spyOn(useItemsModule, "useUpdateItem").mockReturnValue({
      mutateAsync: mock(async () => baseItem),
      isPending: false,
    } as unknown as ReturnType<typeof useItemsModule.useUpdateItem>);
    spyOn(useItemLotsModule, "useUpdateLot").mockReturnValue({
      mutateAsync: mock(async () => baseLot),
      isPending: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useUpdateLot>);
    spyOn(useItemLotsModule, "useCreateLot").mockReturnValue({
      mutateAsync: mock(async () => baseLot),
      isPending: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useCreateLot>);
    lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
      data: [baseLot],
    } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
  });

  afterEach(() => {
    itemSpy.mockRestore();
    lotsSpy.mockRestore();
  });

  it("item_type / expiry_type を ItemForm の defaultValues に渡す", () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: { ...baseItem, item_type: "daily_goods", expiry_type: "use_by" },
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);

    render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });

    const props = itemFormSpy.mock.calls[0]?.[0] as { defaultValues: Partial<ItemFormValues> };
    expect(props.defaultValues.item_type).toBe("daily_goods");
    expect(props.defaultValues.expiry_type).toBe("use_by");
  });

  it("未設定のアイテムでは null を渡す（カテゴリ既定への追従を保つ）", () => {
    itemSpy = spyOn(useItemsModule, "useItem").mockReturnValue({
      data: baseItem,
      isLoading: false,
    } as ReturnType<typeof useItemsModule.useItem>);

    render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });

    const props = itemFormSpy.mock.calls[0]?.[0] as { defaultValues: Partial<ItemFormValues> };
    expect(props.defaultValues.item_type).toBeNull();
    expect(props.defaultValues.expiry_type).toBeNull();
  });
});

// #1299: 複数ロット編集時、選択ロットの null（未開封・期限なし）を集計値
// (items.opened_remaining / expiry_date) で埋めてはならない。
describe("EditItemPage - 選択ロットの defaultValues (#1299)", () => {
  it("選択ロットの opened_remaining / 日付が null のとき、item の集計値へフォールバックしない", () => {
    const aggregateItem: Item = {
      ...baseItem,
      units: 3,
      opened_remaining: 200,
      purchase_date: "2026-05-01",
      expiry_date: "2026-12-01",
    };
    const lotA: ItemLot = { ...baseLot, id: "lot-a", units: 1 };
    const lotB: ItemLot = {
      ...baseLot,
      id: "lot-b",
      units: 2,
      opened_remaining: 200,
      purchase_date: "2026-05-01",
      expiry_date: "2026-12-01",
    };
    const spies = [
      spyOn(useItemsModule, "useItem").mockReturnValue({
        data: aggregateItem,
        isLoading: false,
      } as ReturnType<typeof useItemsModule.useItem>),
      spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
        data: [lotA, lotB],
      } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>),
      spyOn(useTagsModule, "useTags").mockReturnValue({
        data: [],
      } as unknown as ReturnType<typeof useTagsModule.useTags>),
      spyOn(useTagsModule, "useItemTagIds").mockReturnValue({
        data: [],
        isSuccess: true,
      } as unknown as ReturnType<typeof useTagsModule.useItemTagIds>),
      spyOn(useItemLotsModule, "useUpdateLot").mockReturnValue({
        mutateAsync: mock(async () => lotA),
      } as unknown as ReturnType<typeof useItemLotsModule.useUpdateLot>),
      spyOn(useItemLotsModule, "useCreateLot").mockReturnValue({
        mutateAsync: mock(async () => lotA),
      } as unknown as ReturnType<typeof useItemLotsModule.useCreateLot>),
      spyOn(useItemsModule, "useUpdateItem").mockReturnValue({
        mutateAsync: mock(async () => aggregateItem),
      } as unknown as ReturnType<typeof useItemsModule.useUpdateItem>),
    ];
    let captured: Partial<ItemFormValues> | undefined;
    itemFormSpy.mockImplementation(((props: { defaultValues?: Partial<ItemFormValues> }) => {
      captured = props.defaultValues;
      return <div />;
    }) as unknown as typeof ItemFormModule.ItemForm);

    render(<EditItemPage itemId="item-1" />, { wrapper: Wrapper });

    // 先頭ロット（lot-a）は未開封・日付なし。ロットBの集計値が混入しないこと。
    expect(captured?.units).toBe(1);
    expect(captured?.opened_remaining).toBeNull();
    expect(captured?.purchase_date).toBeUndefined();
    expect(captured?.expiry_date).toBeUndefined();
    for (const spy of spies) spy.mockRestore();
  });
});
