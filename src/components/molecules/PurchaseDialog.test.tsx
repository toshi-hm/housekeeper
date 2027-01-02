import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useItemLotsModule from "../../hooks/useItemLots";
import * as useMasterDataModule from "../../hooks/useMasterData";
import * as useTagsModule from "../../hooks/useTags";
import { toLocalDateKey } from "../../lib/dateUtils";
import i18n from "../../lib/i18n";
import { ToastContext, type ToastContextValue } from "../../lib/toast-context";
import type { Item, ItemFormValues } from "../../types/item";
import { PurchaseDialog } from "./PurchaseDialog";

const stubToast: ToastContextValue = { toasts: [], toast: () => {}, dismiss: () => {} };

const makeWrapper =
  (queryClient: QueryClient) =>
  ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={stubToast}>{children}</ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );

describe("PurchaseDialog", () => {
  it("renders nothing when closed", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <PurchaseDialog open={false} onSubmit={() => {}} onClose={() => {}} />,
      { wrapper: makeWrapper(qc) },
    );
    expect(container.firstChild).toBeNull();
  });

  it("close button is enabled by default (isSubmitting=false)", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    const { getAllByRole } = render(
      <PurchaseDialog open={true} onSubmit={() => {}} onClose={() => {}} isSubmitting={false} />,
      { wrapper: makeWrapper(qc) },
    );

    const buttons = getAllByRole("button");
    const closeButton = buttons.find((b) => b.querySelector("svg.lucide-x"));
    expect(closeButton).toBeDefined();
    expect((closeButton as HTMLButtonElement).disabled).toBe(false);

    catSpy.mockRestore();
    locSpy.mockRestore();
  });

  it("close button is disabled when isSubmitting=true", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    const { getAllByRole } = render(
      <PurchaseDialog open={true} onSubmit={() => {}} onClose={() => {}} isSubmitting={true} />,
      { wrapper: makeWrapper(qc) },
    );

    const buttons = getAllByRole("button");
    const closeButton = buttons.find((b) => b.querySelector("svg.lucide-x"));
    expect(closeButton).toBeDefined();
    expect((closeButton as HTMLButtonElement).disabled).toBe(true);

    catSpy.mockRestore();
    locSpy.mockRestore();
  });

  it("close button has an accessible label", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    const { getByRole } = render(
      <PurchaseDialog open={true} onSubmit={() => {}} onClose={() => {}} isSubmitting={false} />,
      { wrapper: makeWrapper(qc) },
    );

    expect(getByRole("button", { name: i18n.t("common:close") })).toBeDefined();

    catSpy.mockRestore();
    locSpy.mockRestore();
  });

  it("calls onClose exactly once when the backdrop is clicked", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    const onClose = mock(() => {});

    const { container } = render(
      <PurchaseDialog open={true} onSubmit={() => {}} onClose={onClose} isSubmitting={false} />,
      { wrapper: makeWrapper(qc) },
    );

    fireEvent.click(container.firstChild as Element);
    expect(onClose).toHaveBeenCalledTimes(1);

    catSpy.mockRestore();
    locSpy.mockRestore();
  });

  it("does not call onClose when the dialog content is clicked", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    const onClose = mock(() => {});

    const { getByText } = render(
      <PurchaseDialog open={true} onSubmit={() => {}} onClose={onClose} isSubmitting={false} />,
      { wrapper: makeWrapper(qc) },
    );

    fireEvent.click(getByText(i18n.t("shopping:purchaseDialog")));
    expect(onClose).not.toHaveBeenCalled();

    catSpy.mockRestore();
    locSpy.mockRestore();
  });

  it("calls onClose exactly once when Escape is pressed", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    const onClose = mock(() => {});

    render(
      <PurchaseDialog open={true} onSubmit={() => {}} onClose={onClose} isSubmitting={false} />,
      { wrapper: makeWrapper(qc) },
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    catSpy.mockRestore();
    locSpy.mockRestore();
  });

  it("does not call onClose on Escape while isSubmitting", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    const onClose = mock(() => {});

    render(
      <PurchaseDialog open={true} onSubmit={() => {}} onClose={onClose} isSubmitting={true} />,
      { wrapper: makeWrapper(qc) },
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    catSpy.mockRestore();
    locSpy.mockRestore();
  });

  // #830: 既存アイテムへ統合される場合、フォームの初期値が空欄のまま（＝既存値が
  // 見えない）ままだと、入力しても保存後に消えたように見える。
  describe("existingItem が渡された場合 (#830)", () => {
    const existingItem: Item = {
      id: "item-1",
      user_id: "user-1",
      name: "有機牛乳",
      category_id: null,
      storage_location_id: null,
      units: 0,
      content_amount: 1000,
      content_unit: "mL",
      notes: "いつものスーパーで購入",
      minimum_stock: 1,
      auto_reorder: true,
      reorder_threshold: 1,
      expiry_type: "best_before",
      image_path: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };

    it("統合先アイテム名を知らせるバナーを表示する", () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

      const { getByText } = render(
        <PurchaseDialog
          open={true}
          itemName="有機牛乳"
          existingItem={existingItem}
          onSubmit={() => {}}
          onClose={() => {}}
        />,
        { wrapper: makeWrapper(qc) },
      );

      expect(
        getByText(i18n.t("shopping:mergeIntoExistingItem", { name: "有機牛乳" })),
      ).toBeDefined();

      catSpy.mockRestore();
      locSpy.mockRestore();
    });

    it("メモ欄に既存アイテムの notes を初期表示する", () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

      const { getByLabelText } = render(
        <PurchaseDialog
          open={true}
          itemName="有機牛乳"
          existingItem={existingItem}
          onSubmit={() => {}}
          onClose={() => {}}
        />,
        { wrapper: makeWrapper(qc) },
      );

      expect((getByLabelText(i18n.t("items:notes")) as HTMLTextAreaElement).value).toBe(
        "いつものスーパーで購入",
      );

      catSpy.mockRestore();
      locSpy.mockRestore();
    });

    it("保証期限・開封後の使用日数・自動補充の日数を既存値で初期化し、送信で消さない", () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
      const lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
        isSuccess: true,
        data: [],
      } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
      const submitted: ItemFormValues[] = [];

      const { container } = render(
        <PurchaseDialog
          open={true}
          itemName="ドライヤー"
          existingItem={{
            ...existingItem,
            item_type: "daily_goods",
            warranty_until: "2028-01-01",
            days_use_after_opening: 30,
            reorder_lead_days: 5,
          }}
          onSubmit={(values) => submitted.push(values)}
          onClose={() => {}}
        />,
        { wrapper: makeWrapper(qc) },
      );
      fireEvent.submit(container.querySelector("form")!);

      expect(submitted[0]).toMatchObject({
        warranty_until: "2028-01-01",
        days_use_after_opening: 30,
        reorder_lead_days: 5,
      });

      catSpy.mockRestore();
      locSpy.mockRestore();
      lotsSpy.mockRestore();
    });

    it("ロットの読み込みが終わっても入力中の値を消さず、未入力の購入店だけを補う (#1462)", async () => {
      const user = userEvent.setup();
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
      const lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
        isSuccess: false,
        data: undefined,
      } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
      const renderDialog = () => (
        <PurchaseDialog
          open={true}
          itemName="牛乳"
          existingItem={existingItem}
          onSubmit={() => {}}
          onClose={() => {}}
        />
      );
      const { container, rerender } = render(renderDialog(), { wrapper: makeWrapper(qc) });
      const field = (id: string) => container.querySelector<HTMLInputElement>(id)!;
      await user.clear(field("#units"));
      await user.type(field("#units"), "3");
      await user.type(field("#expiry_date"), "2027-01-05");

      lotsSpy.mockReturnValue({
        isSuccess: true,
        data: [{ id: "lot-1", store_name: "駅前スーパー" }],
      } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
      rerender(renderDialog());

      expect(field("#units").value).toBe("3");
      expect(field("#expiry_date").value).toBe("2027-01-05");
      expect(field("#store_name").value).toBe("駅前スーパー");

      catSpy.mockRestore();
      locSpy.mockRestore();
      lotsSpy.mockRestore();
    });

    it("内包量・単位・購入店・タグを既存値で初期表示し、内包量は変更不可にする", () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
      const tagsSpy = spyOn(useTagsModule, "useTags").mockReturnValue({
        data: [{ id: "tag-1", name: "常備品" }],
      } as unknown as ReturnType<typeof useTagsModule.useTags>);
      const itemTagsSpy = spyOn(useTagsModule, "useItemTagIds").mockReturnValue({
        isSuccess: true,
        data: ["tag-1"],
      } as ReturnType<typeof useTagsModule.useItemTagIds>);
      const lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
        isSuccess: true,
        data: [
          { id: "l1", store_name: "古い店" },
          { id: "l2", store_name: null },
          { id: "l3", store_name: "近所のスーパー" },
        ],
      } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
      const onSubmit = mock(() => {});

      const { getByLabelText, getByText, container } = render(
        <PurchaseDialog
          open={true}
          itemName="有機牛乳"
          existingItem={existingItem}
          onSubmit={onSubmit}
          onClose={() => {}}
        />,
        { wrapper: makeWrapper(qc) },
      );

      const amount = getByLabelText(i18n.t("items:contentAmount")) as HTMLInputElement;
      expect(amount.value).toBe("1000");
      expect(amount.disabled).toBe(true);
      expect((getByLabelText(i18n.t("items:storeName")) as HTMLInputElement).value).toBe(
        "近所のスーパー",
      );
      expect(getByText("常備品")).toBeDefined();

      fireEvent.submit(container.querySelector("form") as HTMLFormElement);
      expect(onSubmit).toHaveBeenCalledTimes(1);
      const [values, tagIds] = onSubmit.mock.calls[0] as unknown as [
        { content_amount: number; content_unit: string; store_name: string | null },
        string[],
      ];
      expect(values).toMatchObject({
        content_amount: 1000,
        content_unit: "mL",
        store_name: "近所のスーパー",
      });
      expect(tagIds).toEqual(["tag-1"]);

      catSpy.mockRestore();
      locSpy.mockRestore();
      tagsSpy.mockRestore();
      itemTagsSpy.mockRestore();
      lotsSpy.mockRestore();
    });

    it("既存タグの取得が未完了のうちに送信してもタグ一式(空配列)を渡さない", () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
      const tagsSpy = spyOn(useTagsModule, "useTags").mockReturnValue({
        data: [],
      } as unknown as ReturnType<typeof useTagsModule.useTags>);
      const itemTagsSpy = spyOn(useTagsModule, "useItemTagIds").mockReturnValue({
        isSuccess: false,
        data: undefined,
      } as unknown as ReturnType<typeof useTagsModule.useItemTagIds>);
      const lotsSpy = spyOn(useItemLotsModule, "useItemLots").mockReturnValue({
        isSuccess: true,
        data: [],
      } as unknown as ReturnType<typeof useItemLotsModule.useItemLots>);
      const onSubmit = mock(() => {});

      const { container } = render(
        <PurchaseDialog
          open={true}
          itemName="有機牛乳"
          existingItem={existingItem}
          onSubmit={onSubmit}
          onClose={() => {}}
        />,
        { wrapper: makeWrapper(qc) },
      );

      fireEvent.submit(container.querySelector("form") as HTMLFormElement);
      expect(onSubmit).toHaveBeenCalledTimes(1);
      const [, tagIds] = onSubmit.mock.calls[0] as unknown as [unknown, string[] | undefined];
      expect(tagIds).toBeUndefined();

      catSpy.mockRestore();
      locSpy.mockRestore();
      tagsSpy.mockRestore();
      itemTagsSpy.mockRestore();
      lotsSpy.mockRestore();
    });

    it("existingItem が無い通常の購入では既存値バナーを表示しない", () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

      const { queryByText } = render(
        <PurchaseDialog open={true} itemName="牛乳" onSubmit={() => {}} onClose={() => {}} />,
        { wrapper: makeWrapper(qc) },
      );

      expect(queryByText(i18n.t("shopping:mergeIntoExistingItem", { name: "牛乳" }))).toBeNull();

      catSpy.mockRestore();
      locSpy.mockRestore();
    });
  });

  // #929 セルフレビュー: existingItem の item_type を渡し忘れると、日用品への
  // 統合なのに期限欄が出て、入力された期限がロット経由でアイテムに戻ってしまう。
  it("統合先が日用品のアイテムなら期限欄を出さない", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useCategories>);
    const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    const existingItem = {
      id: "item-1",
      user_id: "user-1",
      name: "食器用洗剤",
      units: 1,
      content_amount: 1,
      content_unit: "個",
      item_type: "daily_goods",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    } as Item;

    const { container, getByRole } = render(
      <PurchaseDialog
        open={true}
        itemName="食器用洗剤"
        existingItem={existingItem}
        onSubmit={() => {}}
        onClose={() => {}}
      />,
      { wrapper: makeWrapper(qc) },
    );

    expect(container.querySelector("#expiry_date")).toBeNull();
    expect(
      getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");

    catSpy.mockRestore();
    locSpy.mockRestore();
  });
  describe("数量と購入日の初期値 (#1415, #1562)", () => {
    const renderWithUnits = (
      defaultUnits: number | null | undefined,
      existingItem?: Item,
      field = "#units",
    ) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const catSpy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useCategories>);
      const locSpy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
        data: [],
      } as ReturnType<typeof useMasterDataModule.useStorageLocations>);
      const view = render(
        <PurchaseDialog
          open={true}
          itemName="牛乳"
          existingItem={existingItem}
          defaultUnits={defaultUnits}
          onSubmit={() => {}}
          onClose={() => {}}
        />,
        { wrapper: makeWrapper(qc) },
      );
      const unitsValue = (view.container.querySelector(field) as HTMLInputElement).value;
      catSpy.mockRestore();
      locSpy.mockRestore();
      return unitsValue;
    };

    it("新しく作るアイテムには、設定のデフォルト単位を使う", () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.setQueryData(["settings"], { user_id: "user-1", default_unit: "g" });
      const onSubmit = mock((_: ItemFormValues) => {});
      const { container } = render(
        <PurchaseDialog open itemName="小麦粉" onSubmit={onSubmit} onClose={() => {}} />,
        { wrapper: makeWrapper(qc) },
      );
      fireEvent.submit(container.querySelector("form")!);
      expect(onSubmit.mock.calls[0]?.[0].content_unit).toBe("g");
    });

    it("購入日は今日を初期値にする (#1562)", () => {
      const existingItem = { id: "item-1", name: "牛乳", content_amount: 1, content_unit: "本" };
      const today = toLocalDateKey(new Date());
      expect(renderWithUnits(1, undefined, "#purchase_date")).toBe(today);
      expect(renderWithUnits(1, existingItem as Item, "#purchase_date")).toBe(today);
    });

    it("買い物リストの希望数を数量の初期値にする", () => {
      expect(renderWithUnits(3)).toBe("3");
    });

    it("既存アイテムへ統合する場合も希望数を初期値にする", () => {
      const existingItem = {
        id: "item-1",
        user_id: "user-1",
        name: "牛乳",
        units: 0,
        content_amount: 1000,
        content_unit: "mL",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      } as Item;
      expect(renderWithUnits(2, existingItem)).toBe("2");
    });

    it("希望数が未指定・不正な値なら 1 にする", () => {
      expect(renderWithUnits(undefined)).toBe("1");
      expect(renderWithUnits(null)).toBe("1");
      expect(renderWithUnits(0)).toBe("1");
      expect(renderWithUnits(1.5)).toBe("1");
    });
  });
});
