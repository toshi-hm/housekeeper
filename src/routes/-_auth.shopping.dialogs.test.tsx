import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode, useState } from "react";
import { I18nextProvider } from "react-i18next";

import * as BarcodeScannerModule from "@/components/organisms/BarcodeScanner";
import * as useBarcodeLookupModule from "@/hooks/useBarcodeLookup";
import * as useItemLotsModule from "@/hooks/useItemLots";
import * as useItemsModule from "@/hooks/useItems";
import * as useMasterDataModule from "@/hooks/useMasterData";
import * as useShoppingListModule from "@/hooks/useShoppingList";
import * as useTagsModule from "@/hooks/useTags";
import i18n from "@/lib/i18n";
import { ToastContext } from "@/lib/toast-context";
import type { PurchaseInput } from "@/types/shopping";

import { ShoppingPage } from "./_auth.shopping";

const Wrapper = ({ children }: { children: ReactNode }) => {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={{ toasts: [], toast: () => "", dismiss: () => {} }}>
          {children}
        </ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );
};

const milk = {
  id: "item-1",
  name: "牛乳",
  category_id: "cat-1",
  storage_location_id: "loc-1",
  notes: "低脂肪",
  minimum_stock: 2,
  auto_reorder: true,
  content_amount: 1000,
  content_unit: "mL",
  units: 1,
};
const plannedRow = {
  id: "row-1",
  name: "牛乳",
  desired_units: 1,
  linked_item_id: "item-1",
  status: "planned",
  note: null,
};

const spies: { mockRestore: () => void }[] = [];
/** hook の戻り値のうち、画面が使う項目だけを差し替える。 */
const stub = <T extends object, K extends keyof T>(target: T, method: K, value: unknown) => {
  const spy = spyOn(target, method as never);
  (spy as unknown as { mockReturnValue: (v: unknown) => void }).mockReturnValue(value);
  spies.push(spy);
};

describe("ShoppingPage のダイアログ", () => {
  beforeEach(() => {
    stub(useMasterDataModule, "useCategories", { data: [{ id: "cat-1", name: "飲料" }] });
    stub(useMasterDataModule, "useStorageLocations", { data: [{ id: "loc-1", name: "冷蔵庫" }] });
    stub(useItemLotsModule, "useItemLots", { data: [], isSuccess: true });
    stub(useItemLotsModule, "useStoreNameSuggestions", { data: [] });
    stub(useTagsModule, "useTags", { data: [] });
    stub(useTagsModule, "useItemTagIds", { data: [], isSuccess: true });
    stub(useShoppingListModule, "useShoppingList", { data: [plannedRow], isLoading: false });
  });

  afterEach(() => {
    cleanup();
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  const openPurchase = (view: ReturnType<typeof render>) =>
    fireEvent.click(
      view.getAllByRole("button", { name: new RegExp(i18n.t("shopping:markPurchased")) })[0]!,
    );

  it("在庫の取得中はフォームを出さず、取得後に既存アイテムの値で始める (#1472)", async () => {
    const purchase = mock((_: PurchaseInput) => Promise.resolve({ ...milk, _stacked: true }));
    stub(useShoppingListModule, "usePurchaseShoppingItem", { mutateAsync: purchase });
    stub(useItemsModule, "useItems", { data: undefined, isLoading: true });
    const view = render(<ShoppingPage />, { wrapper: Wrapper });
    openPurchase(view);
    expect(view.getByRole("dialog").querySelector("form")).toBeNull();

    stub(useItemsModule, "useItems", { data: [milk], isLoading: false });
    view.rerender(<ShoppingPage />);
    fireEvent.submit(view.getByRole("dialog").querySelector("form")!);
    await waitFor(() => expect(purchase).toHaveBeenCalledTimes(1));
    const input = purchase.mock.calls[0]![0];
    expect(input.applyMergeFields).toBe(true);
    expect(input.itemValues).toMatchObject({
      category_id: "cat-1",
      storage_location_id: "loc-1",
      notes: "低脂肪",
      minimum_stock: 2,
      auto_reorder: true,
    });
  });

  it("オフラインなどで空のフォームを出した後に既存アイテムが見つかったら、その値に変える (#1472)", () => {
    stub(useItemsModule, "useItems", { data: undefined, isLoading: false });
    const view = render(<ShoppingPage />, { wrapper: Wrapper });
    openPurchase(view);
    stub(useItemsModule, "useItems", { data: [milk], isLoading: false });
    view.rerender(<ShoppingPage />);
    expect(view.container.querySelector<HTMLTextAreaElement>("#notes")?.value).toBe("低脂肪");
  });

  it("変換を確定する Enter では追加せず、その後の Enter で追加する (#1474)", async () => {
    const upsert = mock(() => Promise.resolve({}));
    stub(useShoppingListModule, "useUpsertShoppingItem", { mutateAsync: upsert });
    stub(useItemsModule, "useItems", { data: [milk], isLoading: false });
    const view = render(<ShoppingPage />, { wrapper: Wrapper });
    fireEvent.click(view.getAllByRole("button", { name: i18n.t("shopping:addItem") })[0]!);
    const input = view.getByLabelText(i18n.t("shopping:itemName"));
    fireEvent.change(input, { target: { value: "ぎゅうにゅう" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(upsert).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
  });

  it("スキャンの照合中に閉じたら、照合が終わっても開き直さない (#1475)", async () => {
    let resolveLookup: (result: unknown) => void = () => {};
    const lookup = mock(() => new Promise((resolve) => (resolveLookup = resolve)));
    stub(useBarcodeLookupModule, "useBarcodeLookup", { lookup, error: null });
    stub(useItemsModule, "findActiveItemByBarcode", Promise.resolve(null));
    stub(useItemsModule, "useItems", { data: [milk], isLoading: false });
    const scannerSpy = spyOn(BarcodeScannerModule, "BarcodeScanner").mockImplementation(
      ({ onScan }) => <button onClick={() => onScan("4901234567894")}>scan</button>,
    );
    spies.push(scannerSpy);
    const view = render(<ShoppingPage />, { wrapper: Wrapper });
    fireEvent.click(view.getByRole("button", { name: i18n.t("shopping:scanAdd") }));
    fireEvent.click(view.getByRole("button", { name: "scan" }));
    await waitFor(() => expect(lookup).toHaveBeenCalled());

    fireEvent.click(view.getByRole("dialog").querySelector("button")!);
    expect(view.queryByRole("dialog")).toBeNull();
    await act(async () => {
      resolveLookup({ product: { name: "お茶" } });
    });
    expect(view.queryByRole("dialog")).toBeNull();
  });
});
