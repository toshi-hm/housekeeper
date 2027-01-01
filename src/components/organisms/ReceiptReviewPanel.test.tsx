import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type ReactNode, useState } from "react";
import { I18nextProvider } from "react-i18next";

import * as useItemLotsModule from "@/hooks/useItemLots";
import * as useItemsModule from "@/hooks/useItems";
import * as useMasterDataModule from "@/hooks/useMasterData";
import * as useReceiptPriceHistoryModule from "@/hooks/useReceiptPriceHistory";
import i18n from "@/lib/i18n";
import type { ReceiptDraftItem } from "@/types/receipt";

import { ReceiptReviewPanel } from "./ReceiptReviewPanel";

const draft: ReceiptDraftItem = {
  id: "d1",
  name: "牛乳",
  quantity: 1,
  unitPrice: 248,
  confidence: "high",
  categoryId: null,
  storageLocationId: null,
  expiryDate: null,
  included: true,
};

const Wrapper = ({ children }: { children: ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </I18nextProvider>
  );
};

describe("ReceiptReviewPanel remove (#923)", () => {
  afterEach(() => {
    mock.restore();
  });

  // #923: bulk registration leaves a partially-failed row's status as
  // "failed" (see handleBulkRegister below), and previously nothing could
  // remove it from the review list. Exercise the real failure path (not a
  // hand-set status prop) to make sure removeDraft is reachable from a
  // genuinely failed row.
  test("a row that failed bulk registration can be removed from the list", async () => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
    spyOn(useReceiptPriceHistoryModule, "useReceiptPriceHistory").mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useReceiptPriceHistoryModule.useReceiptPriceHistory>);
    spyOn(useItemsModule, "useCreateItem").mockReturnValue({
      mutateAsync: async () => {
        throw new Error("simulated registration failure");
      },
    } as unknown as ReturnType<typeof useItemsModule.useCreateItem>);

    const onDraftsChange = mock((drafts: ReceiptDraftItem[]) => drafts);
    const { findByRole } = render(
      <ReceiptReviewPanel
        drafts={[draft]}
        storeName={null}
        onDraftsChange={onDraftsChange}
        onStoreNameChange={() => {}}
        onDone={() => {}}
      />,
      { wrapper: Wrapper },
    );

    const bulkRegisterButton = await findByRole("button", {
      name: i18n.t("bulkRegister", { ns: "receiptScan", count: 1 }),
    });
    fireEvent.click(bulkRegisterButton);

    // Once mutateAsync rejects, the row's status flips to "failed" and
    // ReceiptLineItemRow now renders its delete button for that status too.
    const removeButton = await findByRole("button", {
      name: i18n.t("removeRow", { ns: "receiptScan" }),
    });
    fireEvent.click(removeButton);

    expect(onDraftsChange).toHaveBeenCalledWith([]);
  });

  test("一括登録中は、順番待ちの行も編集・削除できない (#1473)", async () => {
    const drafts = ["牛乳", "パン"].map((name, i) => ({ ...draft, id: `d${i}`, name }));
    const stubData = { data: [] };
    spyOn(useMasterDataModule, "useCategories").mockReturnValue(
      stubData as unknown as ReturnType<typeof useMasterDataModule.useCategories>,
    );
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue(
      stubData as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>,
    );
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue(
      stubData as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>,
    );
    spyOn(useReceiptPriceHistoryModule, "useReceiptPriceHistory").mockReturnValue(
      stubData as unknown as ReturnType<typeof useReceiptPriceHistoryModule.useReceiptPriceHistory>,
    );
    // 1 行目は失敗し、2 行目の登録は終わらない
    spyOn(useItemsModule, "useCreateItem").mockReturnValue({
      mutateAsync: ({ values }: { values: { name: string } }) =>
        values.name === "牛乳" ? Promise.reject(new Error("failed")) : new Promise(() => {}),
    } as unknown as ReturnType<typeof useItemsModule.useCreateItem>);
    const onDraftsChange = mock(() => {});

    const { getByRole, getByDisplayValue } = render(
      <ReceiptReviewPanel
        drafts={drafts}
        storeName={null}
        onDraftsChange={onDraftsChange}
        onStoreNameChange={() => {}}
        onDone={() => {}}
      />,
      { wrapper: Wrapper },
    );
    const waiting = getByDisplayValue("パン") as HTMLInputElement;
    expect(waiting.disabled).toBe(false);
    fireEvent.click(
      getByRole("button", { name: i18n.t("bulkRegister", { ns: "receiptScan", count: 2 }) }),
    );
    expect(waiting.disabled).toBe(true);

    // 失敗した行も、全体が終わるまで削除できない
    const remove = await waitFor(() =>
      getByRole("button", { name: i18n.t("removeRow", { ns: "receiptScan" }) }),
    );
    fireEvent.click(remove);
    expect(onDraftsChange).not.toHaveBeenCalled();
  });
});

describe("ReceiptReviewPanel — 商品名のない行 (#1597)", () => {
  afterEach(() => {
    mock.restore();
  });

  const renderPanel = (drafts: ReceiptDraftItem[]) => {
    const empty = { data: [] };
    spyOn(useMasterDataModule, "useCategories").mockReturnValue(
      empty as unknown as ReturnType<typeof useMasterDataModule.useCategories>,
    );
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue(
      empty as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>,
    );
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue(
      empty as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>,
    );
    spyOn(useReceiptPriceHistoryModule, "useReceiptPriceHistory").mockReturnValue(
      empty as unknown as ReturnType<typeof useReceiptPriceHistoryModule.useReceiptPriceHistory>,
    );
    const mutateAsync = mock(async () => {});
    spyOn(useItemsModule, "useCreateItem").mockReturnValue({
      mutateAsync,
    } as unknown as ReturnType<typeof useItemsModule.useCreateItem>);
    const onDone = mock(() => {});
    const view = render(
      <ReceiptReviewPanel
        drafts={drafts}
        storeName={null}
        onDraftsChange={() => {}}
        onStoreNameChange={() => {}}
        onDone={onDone}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(
      view.getByRole("button", { name: i18n.t("bulkRegister", { ns: "receiptScan", count: 1 }) }),
    );
    return { ...view, mutateAsync, onDone };
  };

  test("入力のある行に名前がなければ、エラーを出して登録しない", () => {
    const view = renderPanel([draft, { ...draft, id: "d2", name: "", unitPrice: 398 }]);
    expect(view.getByRole("alert").textContent).toBe(i18n.t("nameRequired", { ns: "receiptScan" }));
    expect(view.mutateAsync).not.toHaveBeenCalled();
    expect(view.onDone).not.toHaveBeenCalled();
    // 行が多いと画面外になるため、エラーの行へ移る。
    const nameFields = view.getAllByRole("textbox", { name: i18n.t("name", { ns: "items" }) });
    expect(document.activeElement).toBe(nameFields[1] ?? null);
  });

  test("何も入力していない行と、登録対象から外した行は無視する", async () => {
    const view = renderPanel([
      draft,
      { ...draft, id: "d2", name: "", unitPrice: null },
      { ...draft, id: "d3", name: "", included: false },
    ]);
    await waitFor(() => expect(view.onDone).toHaveBeenCalledWith({ succeeded: 1, failed: 0 }));
  });
});

// #941: ReceiptReviewPanel wires each row's price-increase alert from
// useReceiptPriceHistory + computeReceiptPriceIncreaseAlert (exact item name
// x current store name match, mirroring #697's "2件以上のデータ" gate).
describe("ReceiptReviewPanel price increase alert wiring (#941)", () => {
  afterEach(() => {
    mock.restore();
  });

  const mockCommonHooks = () => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
    spyOn(useItemsModule, "useCreateItem").mockReturnValue({
      mutateAsync: async () => {},
    } as unknown as ReturnType<typeof useItemsModule.useCreateItem>);
  };

  test("shows the price increase badge when the row's item x store has 2+ prior purchases above the threshold", async () => {
    mockCommonHooks();
    spyOn(useReceiptPriceHistoryModule, "useReceiptPriceHistory").mockReturnValue({
      data: [
        {
          itemName: "牛乳",
          storeName: "スーパーA",
          unitPrice: 200,
          purchaseDate: "2026-07-01",
          createdAt: "2026-07-01T00:00:00.000Z",
        },
        {
          itemName: "牛乳",
          storeName: "スーパーA",
          unitPrice: 200,
          purchaseDate: "2026-08-01",
          createdAt: "2026-08-01T00:00:00.000Z",
        },
      ],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useReceiptPriceHistoryModule.useReceiptPriceHistory>);

    const { findByText } = render(
      <ReceiptReviewPanel
        // draft.unitPrice = 248 -> +24% over the 200 baseline (>10% threshold)
        drafts={[draft]}
        storeName="スーパーA"
        onDraftsChange={() => {}}
        onStoreNameChange={() => {}}
        onDone={() => {}}
      />,
      { wrapper: Wrapper },
    );

    expect(await findByText(/24/)).toBeTruthy();
  });

  test("shows no badge when there is only 1 prior purchase for the item x store", async () => {
    mockCommonHooks();
    spyOn(useReceiptPriceHistoryModule, "useReceiptPriceHistory").mockReturnValue({
      data: [
        {
          itemName: "牛乳",
          storeName: "スーパーA",
          unitPrice: 200,
          purchaseDate: "2026-08-01",
          createdAt: "2026-08-01T00:00:00.000Z",
        },
      ],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useReceiptPriceHistoryModule.useReceiptPriceHistory>);

    const { queryByText, findByDisplayValue } = render(
      <ReceiptReviewPanel
        drafts={[draft]}
        storeName="スーパーA"
        onDraftsChange={() => {}}
        onStoreNameChange={() => {}}
        onDone={() => {}}
      />,
      { wrapper: Wrapper },
    );

    await findByDisplayValue(draft.name);
    expect(queryByText(/%/)).toBeNull();
  });

  test("shows no badge when the item name does not match exactly (no fuzzy matching)", async () => {
    mockCommonHooks();
    spyOn(useReceiptPriceHistoryModule, "useReceiptPriceHistory").mockReturnValue({
      data: [
        {
          itemName: "成分無調整牛乳",
          storeName: "スーパーA",
          unitPrice: 200,
          purchaseDate: "2026-07-01",
          createdAt: "2026-07-01T00:00:00.000Z",
        },
        {
          itemName: "成分無調整牛乳",
          storeName: "スーパーA",
          unitPrice: 200,
          purchaseDate: "2026-08-01",
          createdAt: "2026-08-01T00:00:00.000Z",
        },
      ],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useReceiptPriceHistoryModule.useReceiptPriceHistory>);

    const { queryByText, findByDisplayValue } = render(
      <ReceiptReviewPanel
        // draft.name is "牛乳", which does not exactly match "成分無調整牛乳"
        drafts={[draft]}
        storeName="スーパーA"
        onDraftsChange={() => {}}
        onStoreNameChange={() => {}}
        onDone={() => {}}
      />,
      { wrapper: Wrapper },
    );

    await findByDisplayValue(draft.name);
    expect(queryByText(/%/)).toBeNull();
  });
});

describe("ReceiptReviewPanel retry success count (#1142)", () => {
  afterEach(() => {
    mock.restore();
  });

  test("失敗行の再試行後、onDoneには全体の登録件数が渡される", async () => {
    const draftA: ReceiptDraftItem = { ...draft, id: "d1", name: "牛乳" };
    const draftB: ReceiptDraftItem = { ...draft, id: "d2", name: "パン" };

    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
    spyOn(useReceiptPriceHistoryModule, "useReceiptPriceHistory").mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useReceiptPriceHistoryModule.useReceiptPriceHistory>);
    let breadAttempts = 0;
    spyOn(useItemsModule, "useCreateItem").mockReturnValue({
      mutateAsync: async ({ values }: { values: { name: string } }) => {
        if (values.name === "パン") {
          breadAttempts += 1;
          if (breadAttempts === 1) throw new Error("simulated registration failure");
        }
      },
    } as unknown as ReturnType<typeof useItemsModule.useCreateItem>);

    const onDone = mock<(result: { succeeded: number; failed: number }) => void>();
    const Harness = () => {
      const [drafts, setDrafts] = useState([draftA, draftB]);
      return (
        <ReceiptReviewPanel
          drafts={drafts}
          storeName={null}
          onDraftsChange={setDrafts}
          onStoreNameChange={() => {}}
          onDone={onDone}
        />
      );
    };
    const { findByRole } = render(<Harness />, { wrapper: Wrapper });

    fireEvent.click(
      await findByRole("button", { name: i18n.t("bulkRegister", { ns: "receiptScan", count: 2 }) }),
    );
    // 1回目: 牛乳は成功、パンは失敗 → 残り1件で再試行ボタンが出る
    const retryButton = await findByRole("button", {
      name: i18n.t("bulkRegister", { ns: "receiptScan", count: 1 }),
    });
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(retryButton);

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone.mock.calls[0]?.[0]).toEqual({ succeeded: 2, failed: 0 });
  });
});
