import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as BarcodeScannerModule from "@/components/organisms/BarcodeScanner";
import * as useBarcodeLookupModule from "@/hooks/useBarcodeLookup";
import * as useCustomUnitsModule from "@/hooks/useCustomUnits";
import * as useItemLotsModule from "@/hooks/useItemLots";
import * as useItemsModule from "@/hooks/useItems";
import * as useMasterDataModule from "@/hooks/useMasterData";
import * as useSuggestedLocationModule from "@/hooks/useSuggestedLocation";
import i18n from "@/lib/i18n";
import { loadItemFormDraft, saveItemFormDraft } from "@/lib/itemFormDraft";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { BarcodeLookupResult } from "@/types/barcode";
import type { ItemFormValues } from "@/types/item";

// NewItemPage.test.tsx uses module mocks for ItemForm. Restore them before this
// file dynamically imports the real component so test-file discovery order
// cannot leak the stub into these tests.
mock.restore();
const { ItemForm } = await import("./ItemForm");

const stubToast: ToastContextValue = { toasts: [], toast: () => {}, dismiss: () => {} };

const wrapper = ({ children }: { children: ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={stubToast}>{children}</ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );
};

describe("ItemForm — aria-describedby / aria-invalid (#621)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
  });

  it("名前が未入力で送信するとaria-invalid/aria-describedbyがエラー文言のidを指す", () => {
    const { container } = render(<ItemForm onSubmit={() => {}} />, { wrapper });
    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    const nameInput = container.querySelector("#name") as HTMLInputElement;
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    const describedBy = nameInput.getAttribute("aria-describedby");
    expect(describedBy).toBe("name-error");
    const errorEl = container.querySelector(`#${describedBy}`);
    expect(errorEl).not.toBeNull();
    expect(errorEl?.textContent).not.toBe("");
  });

  it("不備のまま送信すると、送信ボタン上に不備項目と理由の一覧を出し、最初の不備項目へフォーカスする", async () => {
    const { container, getByRole } = render(
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ name: "", purchase_date: "2026-05-10", expiry_date: "2026-05-01" }}
      />,
      { wrapper },
    );
    fireEvent.submit(container.querySelector("form")!);

    const summary = getByRole("alert");
    const text = summary.textContent ?? "";
    expect(text).toContain(i18n.t("items:validationSummaryTitle"));
    expect(text).toContain(`${i18n.t("items:name")}: ${i18n.t("common:required")}`);
    expect(text).toContain(
      `${i18n.t("items:expiryDate")}: ${i18n.t("items:expiryBeforePurchaseDate")}`,
    );
    expect(document.activeElement).toBe(container.querySelector("#name"));

    // 項目を直すと一覧からその行が消える
    await userEvent.type(container.querySelector("#name")!, "牛乳");
    expect(getByRole("alert").textContent).not.toContain(i18n.t("common:required"));
  });

  it("日用品なら、非表示の期限欄に購入日より前の値が残っていても送信できる", () => {
    const onSubmit = mock(() => {});
    const { container, queryByRole } = render(
      <ItemForm
        onSubmit={onSubmit}
        defaultValues={{
          name: "洗剤",
          item_type: "daily_goods",
          purchase_date: "2026-05-10",
          expiry_date: "2026-05-01",
        }}
      />,
      { wrapper },
    );
    expect(container.querySelector("#expiry_date")).toBeNull();
    fireEvent.submit(container.querySelector("form")!);
    expect(queryByRole("alert")).toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("ロットを切り替えると、ロットの項目だけを読み直し、名前などの入力は残す", async () => {
    const form = (lotKey: string, units: number) => (
      <ItemForm
        lotKey={lotKey}
        defaultValues={{ name: "牛乳", units, expiry_date: `2027-01-0${units}` }}
        onSubmit={() => {}}
      />
    );
    const { container, rerender } = render(form("lot-1", 1), { wrapper });
    const value = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)?.value;
    await userEvent.type(container.querySelector("#name")!, "（低脂肪）");

    rerender(form("lot-2", 5));

    expect(value("name")).toBe("牛乳（低脂肪）");
    expect(value("units")).toBe("5");
    expect(value("expiry_date")).toBe("2027-01-05");
  });

  it("自動補充 OFF なら、非表示の補充欄の不正値で送信を止めず、値は null にして渡す", () => {
    const onSubmit = mock<(values: unknown) => void>(() => {});
    const { container } = render(
      <ItemForm
        onSubmit={onSubmit}
        defaultValues={{
          name: "牛乳",
          auto_reorder: false,
          reorder_threshold: -1,
          reorder_lead_days: -2,
        }}
      />,
      { wrapper },
    );
    fireEvent.submit(container.querySelector("form")!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      reorder_threshold: null,
      reorder_lead_days: null,
    });
  });

  it("不備がなければ一覧は表示されない", () => {
    const { container, queryByRole } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "牛乳" }} />,
      { wrapper },
    );
    fireEvent.submit(container.querySelector("form")!);
    expect(queryByRole("alert")).toBeNull();
  });

  it("個数が0の状態でも送信できる（消費し切った在庫のメタデータ編集を許可する、#1093）", () => {
    const onSubmit = mock(() => {});
    const { container } = render(
      <ItemForm onSubmit={onSubmit} defaultValues={{ name: "テスト", units: 0 }} />,
      { wrapper },
    );
    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    const unitsInput = container.querySelector("#units") as HTMLInputElement;
    expect(unitsInput.getAttribute("aria-invalid")).toBe("false");
    expect(onSubmit).toHaveBeenCalled();
  });

  it("エラーがない場合はaria-invalidがfalseでaria-describedbyは付与されない（minimum_stock）", () => {
    const { container } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "テスト", units: 1 }} />,
      { wrapper },
    );
    const minStockInput = container.querySelector("#minimum_stock") as HTMLInputElement;
    expect(minStockInput.getAttribute("aria-invalid")).toBe("false");
    // help textのみを指し、エラーidは含まれない
    expect(minStockInput.getAttribute("aria-describedby")).toBe("minimum-stock-help");
  });

  it("期限が購入日より前だと送信がブロックされ、expiry_dateフィールドがaria-invalidになる (#1062)", () => {
    const handleSubmit = mock(() => {});
    const { container } = render(
      <ItemForm
        onSubmit={handleSubmit}
        defaultValues={{
          name: "テスト",
          units: 1,
          purchase_date: "2026-06-10",
          expiry_date: "2026-06-01",
        }}
      />,
      { wrapper },
    );
    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    expect(handleSubmit).not.toHaveBeenCalled();
    const expiryInput = container.querySelector("#expiry_date") as HTMLInputElement;
    expect(expiryInput.getAttribute("aria-invalid")).toBe("true");
    const describedBy = expiryInput.getAttribute("aria-describedby");
    expect(describedBy).toBe("expiry-date-error");
    expect(container.querySelector(`#${describedBy}`)?.textContent).not.toBe("");
  });

  it("期限が購入日と同日以降なら送信できる", () => {
    const handleSubmit = mock(() => {});
    const { container } = render(
      <ItemForm
        onSubmit={handleSubmit}
        defaultValues={{
          name: "テスト",
          units: 1,
          purchase_date: "2026-06-10",
          expiry_date: "2026-06-10",
        }}
      />,
      { wrapper },
    );
    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    expect(handleSubmit).toHaveBeenCalledTimes(1);
  });

  it("バーコード欄が空の状態でEnterキーを押してもフォームは送信されない（#656）", () => {
    const onSubmit = spyOn({ onSubmit: () => {} }, "onSubmit");
    const { container } = render(<ItemForm onSubmit={onSubmit} />, { wrapper });

    const barcodeInput = container.querySelector("#barcode") as HTMLInputElement;
    expect(barcodeInput.value).toBe("");
    fireEvent.keyDown(barcodeInput, { key: "Enter" });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("バーコードを手で変えると onBarcodeEdited を呼ぶ (#1524)", async () => {
    let edited = 0;
    const { container } = render(
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ barcode: "4901234567890" }}
        onBarcodeEdited={() => {
          edited += 1;
        }}
      />,
      { wrapper },
    );
    expect(edited).toBe(0);
    await userEvent.type(container.querySelector("#barcode")!, "1");
    expect(edited).toBe(1);
  });
});

describe("ItemForm — icon-onlyボタンのaria-label (#936)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
  });

  it("バーコード検索・スキャン・期限OCRの各ボタンがaria-labelを持つ", () => {
    const { getByRole } = render(<ItemForm onSubmit={() => {}} />, { wrapper });

    expect(getByRole("button", { name: i18n.t("items:searchBarcode") })).toBeTruthy();
    expect(getByRole("button", { name: i18n.t("items:scanBarcode") })).toBeTruthy();
    expect(getByRole("button", { name: i18n.t("items:expiryScanButtonTitle") })).toBeTruthy();
  });
});

describe("ItemForm — 期限種別セレクタ (#714)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
  });

  it("デフォルトでは未設定が選択されている", () => {
    const { getByRole } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "テスト", units: 1 }} />,
      { wrapper },
    );
    expect(
      getByRole("button", { name: i18n.t("items:expiryTypeUnset") }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("賞味期限を選んで送信するとonSubmitにexpiry_type: 'best_before'が渡る", () => {
    const onSubmit = spyOn({ onSubmit: () => {} }, "onSubmit");
    const { container, getByRole } = render(
      <ItemForm onSubmit={onSubmit} defaultValues={{ name: "テスト", units: 1 }} />,
      { wrapper },
    );

    fireEvent.click(getByRole("button", { name: i18n.t("items:expiryTypeBestBefore") }));

    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ expiry_type: "best_before" }));
  });

  it("既存アイテム編集時はdefaultValues.expiry_typeが反映される", () => {
    const { getByRole } = render(
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ name: "テスト", units: 1, expiry_type: "use_by" }}
      />,
      { wrapper },
    );
    expect(
      getByRole("button", { name: i18n.t("items:expiryTypeUseBy") }).getAttribute("aria-pressed"),
    ).toBe("true");
  });
});

describe("ItemForm — 店舗名 (#697)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: ["○○スーパー", "△△マート"],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
  });

  it("入力した店舗名がonSubmitに渡る", async () => {
    const user = userEvent.setup();
    const onSubmit = spyOn({ onSubmit: () => {} }, "onSubmit");
    const { container } = render(
      <ItemForm onSubmit={onSubmit} defaultValues={{ name: "テスト", units: 1 }} />,
      { wrapper },
    );

    const storeNameInput = container.querySelector("#store_name") as HTMLInputElement;
    await user.type(storeNameInput, "○○スーパー");

    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ store_name: "○○スーパー" }));
  });

  it("空欄で送信するとstore_nameはnullになる", () => {
    const onSubmit = spyOn({ onSubmit: () => {} }, "onSubmit");
    const { container } = render(
      <ItemForm onSubmit={onSubmit} defaultValues={{ name: "テスト", units: 1 }} />,
      { wrapper },
    );

    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ store_name: null }));
  });

  it("useStoreNameSuggestionsの候補がdatalistのoptionとして表示される", () => {
    const { container } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "テスト", units: 1 }} />,
      { wrapper },
    );
    const datalist = container.querySelector("#store-name-suggestions") as HTMLDataListElement;
    const optionValues = [...datalist.querySelectorAll("option")].map((o) => o.value);
    expect(optionValues).toEqual(["○○スーパー", "△△マート"]);
  });

  it("既存アイテム編集時はdefaultValues.store_nameが反映される", () => {
    const { container } = render(
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ name: "テスト", units: 1, store_name: "△△マート" }}
      />,
      { wrapper },
    );
    const storeNameInput = container.querySelector("#store_name") as HTMLInputElement;
    expect(storeNameInput.value).toBe("△△マート");
  });
});

describe("ItemForm — 内包量ロック (#742)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
  });

  it("disableContentAmount=trueの場合、内包量inputがdisabledになりヒント文言が表示される", () => {
    const { container, getByText } = render(
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ name: "テスト", units: 1, content_amount: 1000 }}
        disableContentAmount
      />,
      { wrapper },
    );

    const contentAmountInput = container.querySelector("#content_amount") as HTMLInputElement;
    expect(contentAmountInput.disabled).toBe(true);
    expect(contentAmountInput.getAttribute("aria-describedby")).toBe("content-amount-locked-hint");
    expect(getByText(i18n.t("items:contentAmountLockedHint"))).toBeTruthy();
  });

  it("disableContentAmountを渡さない場合は編集可能で、ヒント文言も表示されない", () => {
    const { container, queryByText } = render(
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ name: "テスト", units: 1, content_amount: 1000 }}
      />,
      { wrapper },
    );

    const contentAmountInput = container.querySelector("#content_amount") as HTMLInputElement;
    expect(contentAmountInput.disabled).toBe(false);
    expect(queryByText(i18n.t("items:contentAmountLockedHint"))).toBeNull();
  });

  it("disabled中でも既存のcontent_amountの値はonSubmitにそのまま渡る", () => {
    const onSubmit = spyOn({ onSubmit: () => {} }, "onSubmit");
    const { container } = render(
      <ItemForm
        onSubmit={onSubmit}
        defaultValues={{ name: "テスト", units: 1, content_amount: 1000 }}
        disableContentAmount
      />,
      { wrapper },
    );

    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ content_amount: 1000 }));
  });
});

describe("ItemForm — 下書き保存/復元 (#672)", () => {
  beforeEach(() => {
    localStorage.clear();
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
  });

  afterEach(() => {
    localStorage.clear();
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
  });

  it("draftKey未指定の場合は下書きバナーが表示されない", () => {
    saveItemFormDraft("new-item", {
      values: { ...emptyValues(), name: "下書き商品" },
      unitsRaw: "1",
      contentAmountRaw: "1",
    });
    const { container } = render(<ItemForm onSubmit={() => {}} />, { wrapper });
    expect(container.textContent).not.toContain(i18n.t("items:draftRestorePrompt"));
  });

  it("前の下書きの復元・破棄が未選択かどうかを親に知らせる (#1560)", () => {
    saveItemFormDraft("new-item", {
      values: { name: "前の下書き", units: 1, content_amount: 1, content_unit: "個" },
      unitsRaw: "1",
      contentAmountRaw: "1",
    });
    const states: boolean[] = [];
    const onPendingDraftChange = (isPending: boolean) => {
      states.push(isPending);
    };
    const { container } = render(
      <ItemForm
        onSubmit={() => {}}
        draftKey="new-item"
        onPendingDraftChange={onPendingDraftChange}
      />,
      { wrapper },
    );
    expect(states.at(-1)).toBe(true);

    const discard = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(i18n.t("items:draftDiscard")),
    );
    fireEvent.click(discard!);
    expect(states.at(-1)).toBe(false);
  });

  it("draftKey指定時、入力後しばらくするとlocalStorageに下書き保存される", async () => {
    const user = userEvent.setup();
    const { container } = render(<ItemForm onSubmit={() => {}} draftKey="new-item" />, {
      wrapper,
    });
    const nameInput = container.querySelector("#name") as HTMLInputElement;
    await user.type(nameInput, "下書き商品");

    await new Promise((resolve) => setTimeout(resolve, 700));

    const draft = loadItemFormDraft("new-item");
    expect(draft?.payload.values.name).toBe("下書き商品");
  });

  it("既存の下書きがある場合、マウント時に復元バナーが表示される", () => {
    saveItemFormDraft("new-item", {
      values: { ...emptyValues(), name: "下書き商品" },
      unitsRaw: "3",
      contentAmountRaw: "2",
    });
    const { container } = render(<ItemForm onSubmit={() => {}} draftKey="new-item" />, {
      wrapper,
    });

    expect(container.textContent).toContain(i18n.t("items:draftRestorePrompt"));
    // 復元前はまだ空のまま
    const nameInput = container.querySelector("#name") as HTMLInputElement;
    expect(nameInput.value).toBe("");
  });

  it("「復元する」を押すとフォームに下書きの値が反映され、バナーが消える", () => {
    saveItemFormDraft("new-item", {
      values: { ...emptyValues(), name: "下書き商品" },
      unitsRaw: "3",
      contentAmountRaw: "2",
    });
    const { container } = render(<ItemForm onSubmit={() => {}} draftKey="new-item" />, {
      wrapper,
    });

    const restoreButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(i18n.t("items:draftRestore")),
    ) as HTMLButtonElement;
    fireEvent.click(restoreButton);

    const nameInput = container.querySelector("#name") as HTMLInputElement;
    expect(nameInput.value).toBe("下書き商品");
    const unitsInput = container.querySelector("#units") as HTMLInputElement;
    expect(unitsInput.value).toBe("3");
    expect(container.textContent).not.toContain(i18n.t("items:draftRestorePrompt"));
  });

  it("「破棄する」を押すとlocalStorageの下書きが削除され、バナーが消える", () => {
    saveItemFormDraft("new-item", {
      values: { ...emptyValues(), name: "下書き商品" },
      unitsRaw: "1",
      contentAmountRaw: "1",
    });
    const { container } = render(<ItemForm onSubmit={() => {}} draftKey="new-item" />, {
      wrapper,
    });

    const discardButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(i18n.t("items:draftDiscard")),
    ) as HTMLButtonElement;
    fireEvent.click(discardButton);

    expect(loadItemFormDraft("new-item")).toBeNull();
    const nameInput = container.querySelector("#name") as HTMLInputElement;
    expect(nameInput.value).toBe("");
    expect(container.textContent).not.toContain(i18n.t("items:draftRestorePrompt"));
  });
});

describe("ItemForm — 保管場所クイック追加時のpin座標クリア (#861)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [{ id: "loc-old", name: "旧保管場所", icon: null, photo_url: null }],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
    spyOn(useMasterDataModule, "useCreateStorageLocation").mockReturnValue({
      mutateAsync: async ({ name }: { name: string }) => ({
        id: "loc-new",
        name,
        icon: null,
        photo_url: null,
      }),
    } as unknown as ReturnType<typeof useMasterDataModule.useCreateStorageLocation>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
    spyOn(useMasterDataModule, "useCreateStorageLocation").mockRestore();
  });

  it("保管場所をその場で新規作成すると、既存のpin_x/pin_yがクリアされる", async () => {
    const user = userEvent.setup();
    const handleSubmit = mock(() => {});
    const { container } = render(
      <ItemForm
        onSubmit={handleSubmit}
        defaultValues={{
          name: "既存アイテム",
          storage_location_id: "loc-old",
          pin_x: 0.3,
          pin_y: 0.4,
        }}
      />,
      { wrapper },
    );

    const trigger = container.querySelector("#storage_location_id") as HTMLButtonElement;
    await user.click(trigger);

    const addButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(i18n.t("items:addStorageLocation")),
    ) as HTMLButtonElement;
    await user.click(addButton);

    const nameInput = container.querySelector(
      'input[placeholder="' + i18n.t("items:addStorageLocation") + '"]',
    ) as HTMLInputElement;
    await user.type(nameInput, "新しい保管場所");

    const confirmButton = container.querySelector(
      `button[aria-label="${i18n.t("common:confirm")}"]`,
    ) as HTMLButtonElement;
    await user.click(confirmButton);

    const form = container.querySelector("form") as HTMLFormElement;
    fireEvent.submit(form);

    expect(handleSubmit).toHaveBeenCalledTimes(1);
    const submitted = handleSubmit.mock.calls[0]?.[0] as { pin_x: unknown; pin_y: unknown };
    expect(submitted.pin_x).toBeNull();
    expect(submitted.pin_y).toBeNull();
  });
});

describe("ItemForm — 保管場所の自動サジェスト (#814)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [
        { id: "loc-fridge", name: "冷蔵庫", icon: null, photo_url: null },
        { id: "loc-pantry", name: "パントリー", icon: null, photo_url: null },
      ],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
    spyOn(useSuggestedLocationModule, "useSuggestedLocation").mockReturnValue({
      data: "loc-fridge",
      isLoading: false,
    } as unknown as ReturnType<typeof useSuggestedLocationModule.useSuggestedLocation>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
    spyOn(useSuggestedLocationModule, "useSuggestedLocation").mockRestore();
  });

  it("enableLocationSuggestion=trueかつ保管場所未選択なら、サジェストされた保管場所を事前選択しヒントを表示する", () => {
    const { container, getByText } = render(
      <ItemForm onSubmit={() => {}} enableLocationSuggestion defaultValues={{ name: "牛乳" }} />,
      { wrapper },
    );
    const trigger = container.querySelector("#storage_location_id") as HTMLButtonElement;
    expect(trigger.textContent).toContain("冷蔵庫");
    expect(getByText(i18n.t("items:suggestedLocationHint"))).toBeDefined();
  });

  it("enableLocationSuggestion=falseなら、サジェストを事前選択しない", () => {
    const { container, queryByText } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "牛乳" }} />,
      { wrapper },
    );
    const trigger = container.querySelector("#storage_location_id") as HTMLButtonElement;
    expect(trigger.textContent).not.toContain("冷蔵庫");
    expect(queryByText(i18n.t("items:suggestedLocationHint"))).toBeNull();
  });

  it("既にdefaultValuesで保管場所が指定されている場合は、サジェストで上書きしない", () => {
    const { container, queryByText } = render(
      <ItemForm
        onSubmit={() => {}}
        enableLocationSuggestion
        defaultValues={{ name: "牛乳", storage_location_id: "loc-pantry" }}
      />,
      { wrapper },
    );
    const trigger = container.querySelector("#storage_location_id") as HTMLButtonElement;
    expect(trigger.textContent).toContain("パントリー");
    expect(queryByText(i18n.t("items:suggestedLocationHint"))).toBeNull();
  });

  it("ユーザーが手動で保管場所を選択すると、サジェストのヒントは消え送信値も手動選択が使われる", async () => {
    const user = userEvent.setup();
    const handleSubmit = mock(() => {});
    const { container, queryByText } = render(
      <ItemForm
        onSubmit={handleSubmit}
        enableLocationSuggestion
        defaultValues={{ name: "牛乳" }}
      />,
      { wrapper },
    );

    const trigger = container.querySelector("#storage_location_id") as HTMLButtonElement;
    await user.click(trigger);
    const pantryOption = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes("パントリー"),
    ) as HTMLElement;
    await user.click(pantryOption);

    expect(queryByText(i18n.t("items:suggestedLocationHint"))).toBeNull();
    expect(trigger.textContent).toContain("パントリー");

    const form = container.querySelector("form") as HTMLFormElement;
    fireEvent.submit(form);
    expect(handleSubmit).toHaveBeenCalledTimes(1);
    const submitted = handleSubmit.mock.calls[0]?.[0] as { storage_location_id: unknown };
    expect(submitted.storage_location_id).toBe("loc-pantry");
  });

  it("送信時、サジェストされた値がまだ未確定でもstorage_location_idとして送信される", () => {
    const handleSubmit = mock(() => {});
    const { container } = render(
      <ItemForm
        onSubmit={handleSubmit}
        enableLocationSuggestion
        defaultValues={{ name: "牛乳" }}
      />,
      { wrapper },
    );
    const form = container.querySelector("form") as HTMLFormElement;
    fireEvent.submit(form);
    expect(handleSubmit).toHaveBeenCalledTimes(1);
    const submitted = handleSubmit.mock.calls[0]?.[0] as { storage_location_id: unknown };
    expect(submitted.storage_location_id).toBe("loc-fridge");
  });
});

describe("ItemForm — 類似アイテム名のマージ提案 (#990)", () => {
  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
    spyOn(useItemsModule, "useItems").mockReturnValue({
      data: [{ id: "item-1", name: "たまねぎ" }],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemsModule.useItems>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
    spyOn(useItemsModule, "useItems").mockRestore();
  });

  it("enableSimilarItemSuggestion=trueで、名前確定(blur)後に近い既存アイテムがあれば通知を表示する", () => {
    const { container, getByText } = render(
      <ItemForm onSubmit={() => {}} enableSimilarItemSuggestion />,
      {
        wrapper,
      },
    );
    const input = container.querySelector("#name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "たまねき" } });
    fireEvent.blur(input);

    expect(
      getByText(i18n.t("items:similarItemSuggestion.body", { name: "たまねぎ" })),
    ).toBeDefined();
  });

  it("enableSimilarItemSuggestion=falseなら、名前が一致しても通知を表示しない", () => {
    const { container, queryByRole } = render(<ItemForm onSubmit={() => {}} />, { wrapper });
    const input = container.querySelector("#name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "たまねぎ" } });
    fireEvent.blur(input);

    expect(queryByRole("status")).toBeNull();
  });

  it("似た既存アイテムが無ければ通知を表示しない", () => {
    const { container, queryByRole } = render(
      <ItemForm onSubmit={() => {}} enableSimilarItemSuggestion />,
      {
        wrapper,
      },
    );
    const input = container.querySelector("#name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "醤油" } });
    fireEvent.blur(input);

    expect(queryByRole("status")).toBeNull();
  });

  it("「見に行く」操作でonViewSimilarItemに一致したアイテムのidが渡される", () => {
    const onViewSimilarItem = mock(() => {});
    const { container, getByRole } = render(
      <ItemForm
        onSubmit={() => {}}
        enableSimilarItemSuggestion
        onViewSimilarItem={onViewSimilarItem}
      />,
      { wrapper },
    );
    const input = container.querySelector("#name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "たまねき" } });
    fireEvent.blur(input);

    fireEvent.click(getByRole("button", { name: i18n.t("items:similarItemSuggestion.viewLink") }));
    expect(onViewSimilarItem).toHaveBeenCalledWith("item-1");
  });

  it("入力を続けて非類似の名前に変えても、再度blurするまでは直前の通知を保持する", () => {
    const { container, getByRole } = render(
      <ItemForm onSubmit={() => {}} enableSimilarItemSuggestion />,
      { wrapper },
    );
    const input = container.querySelector("#name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "たまねき" } });
    fireEvent.blur(input);
    expect(getByRole("status")).toBeDefined();

    fireEvent.change(input, { target: { value: "醤油" } });
    expect(getByRole("status")).toBeDefined();
  });

  it("名前欄を空にして再度blurすると、直前の一致通知は消える（#1045）", () => {
    const { container, getByRole, queryByRole } = render(
      <ItemForm onSubmit={() => {}} enableSimilarItemSuggestion />,
      { wrapper },
    );
    const input = container.querySelector("#name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "たまねき" } });
    fireEvent.blur(input);
    expect(getByRole("status")).toBeDefined();

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(queryByRole("status")).toBeNull();
  });
});

describe("ItemForm — アイテム種別（食料品 / 日用品）", () => {
  const categories = [
    {
      id: "cat-food",
      user_id: "u1",
      name: "食品",
      kind: "food" as const,
      created_at: "",
      updated_at: "",
    },
    {
      id: "cat-goods",
      user_id: "u1",
      name: "洗剤",
      kind: "daily_goods" as const,
      created_at: "",
      updated_at: "",
    },
  ];

  beforeEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: categories,
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);
    spyOn(useCustomUnitsModule, "useCustomUnits").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useCustomUnitsModule.useCustomUnits>);
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useItemLotsModule.useStoreNameSuggestions>);
  });

  afterEach(() => {
    spyOn(useMasterDataModule, "useCategories").mockRestore();
    spyOn(useMasterDataModule, "useStorageLocations").mockRestore();
    spyOn(useCustomUnitsModule, "useCustomUnits").mockRestore();
    spyOn(useItemLotsModule, "useStoreNameSuggestions").mockRestore();
  });

  it("既定は食料品で、期限日と期限種別の入力欄が表示される", () => {
    const { container, getByRole } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "テスト", units: 1 }} />,
      { wrapper },
    );
    expect(
      getByRole("button", { name: i18n.t("items:itemTypeFood") }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(container.querySelector("#expiry_date")).not.toBeNull();
    expect(getByRole("button", { name: i18n.t("items:expiryTypeUnset") })).toBeDefined();
  });

  it("日用品を選ぶと期限日・期限種別の入力欄が消える（購入日は残る）", () => {
    const { container, getByRole, queryByRole } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "洗剤", units: 1 }} />,
      { wrapper },
    );

    fireEvent.click(getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }));

    expect(container.querySelector("#expiry_date")).toBeNull();
    expect(queryByRole("button", { name: i18n.t("items:expiryTypeUnset") })).toBeNull();
    expect(container.querySelector("#purchase_date")).not.toBeNull();
  });

  it("日用品で送信すると expiry_date / expiry_type が空で送られる（隠れた期限を残さない）", () => {
    const onSubmit = spyOn({ onSubmit: () => {} }, "onSubmit");
    const { container, getByRole } = render(
      <ItemForm
        onSubmit={onSubmit}
        defaultValues={{
          name: "洗剤",
          units: 1,
          expiry_date: "2030-01-01",
          expiry_type: "best_before",
        }}
      />,
      { wrapper },
    );

    fireEvent.click(getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }));
    fireEvent.submit(container.querySelector("form")!);

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        item_type: "daily_goods",
        expiry_date: undefined,
        expiry_type: null,
      }),
    );
  });

  /** QuickAddSelect はネイティブ select ではないため、トリガーを開いて
   *  オプションのボタンをクリックする。 */
  const pickCategory = async (
    user: ReturnType<typeof userEvent.setup>,
    container: HTMLElement,
    label: string,
  ) => {
    await user.click(container.querySelector("#category_id") as HTMLButtonElement);
    const option = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes(label),
    ) as HTMLElement;
    await user.click(option);
  };

  it("種別を手で触っていない間はカテゴリの既定に追従する", async () => {
    const user = userEvent.setup();
    const { container, getByRole } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "洗剤", units: 1 }} />,
      { wrapper },
    );

    await pickCategory(user, container, "洗剤");

    expect(
      getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
    expect(container.querySelector("#expiry_date")).toBeNull();
  });

  it("一度手で種別を選んだらカテゴリを変えても追従しない", async () => {
    const user = userEvent.setup();
    const { container, getByRole } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "ラップ", units: 1 }} />,
      { wrapper },
    );

    fireEvent.click(getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }));
    await pickCategory(user, container, "食品");

    expect(
      getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
  });

  it("種別を明示せずカテゴリ経由で日用品になった状態でカテゴリを追加しても、新カテゴリは食料品になる", async () => {
    const addCategory = mock(async () => ({ id: "cat-new", name: "調味料" }));
    const createSpy = spyOn(useMasterDataModule, "useCreateCategory").mockReturnValue({
      mutateAsync: addCategory,
      isPending: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCreateCategory>);
    const user = userEvent.setup();
    const { container } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "しょうゆ", units: 1 }} />,
      { wrapper },
    );

    // 「洗剤」(daily_goods) を選ぶと実効種別は日用品になるが、明示指定はしていない
    await pickCategory(user, container, "洗剤");
    await user.click(container.querySelector("#category_id") as HTMLButtonElement);
    const addButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(i18n.t("items:addCategory")),
    ) as HTMLButtonElement;
    await user.click(addButton);
    await user.type(
      container.querySelector(
        'input[placeholder="' + i18n.t("items:addCategory") + '"]',
      ) as HTMLInputElement,
      "調味料",
    );
    await user.click(
      container.querySelector(
        `button[aria-label="${i18n.t("common:confirm")}"]`,
      ) as HTMLButtonElement,
    );

    expect(addCategory).toHaveBeenCalledWith({ name: "調味料", kind: "food" });
    createSpy.mockRestore();
  });

  it("種別を明示的に日用品にしてからカテゴリを追加すると、新カテゴリも日用品になる", async () => {
    const addCategory = mock(async () => ({ id: "cat-new", name: "掃除用品" }));
    const createSpy = spyOn(useMasterDataModule, "useCreateCategory").mockReturnValue({
      mutateAsync: addCategory,
      isPending: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCreateCategory>);
    const user = userEvent.setup();
    const { container, getByRole } = render(
      <ItemForm onSubmit={() => {}} defaultValues={{ name: "スポンジ", units: 1 }} />,
      { wrapper },
    );

    await user.click(getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }));
    await user.click(container.querySelector("#category_id") as HTMLButtonElement);
    const addButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(i18n.t("items:addCategory")),
    ) as HTMLButtonElement;
    await user.click(addButton);
    await user.type(
      container.querySelector(
        'input[placeholder="' + i18n.t("items:addCategory") + '"]',
      ) as HTMLInputElement,
      "掃除用品",
    );
    await user.click(
      container.querySelector(
        `button[aria-label="${i18n.t("common:confirm")}"]`,
      ) as HTMLButtonElement,
    );

    expect(addCategory).toHaveBeenCalledWith({ name: "掃除用品", kind: "daily_goods" });
    createSpy.mockRestore();
  });

  it("saves daily goods warranty and clears it when switching to food", () => {
    const onSubmit = mock<(values: ItemFormValues) => void>(() => {});
    const { getByLabelText, getByRole, container, queryByLabelText } = render(
      <ItemForm
        onSubmit={onSubmit}
        defaultValues={{ name: "Vacuum", item_type: "daily_goods", warranty_until: "2027-01-20" }}
      />,
      { wrapper },
    );
    expect(getByLabelText(i18n.t("items:warrantyUntil"))).toBeDefined();
    fireEvent.submit(container.querySelector("form")!);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ warranty_until: "2027-01-20" });
    fireEvent.click(getByRole("button", { name: i18n.t("items:itemTypeFood") }));
    expect(queryByLabelText(i18n.t("items:warrantyUntil"))).toBeNull();
    fireEvent.submit(container.querySelector("form")!);
    expect(onSubmit.mock.calls[1]?.[0]).toMatchObject({ warranty_until: undefined });
  });

  it("個数を 0 にしたら、開封中の残量を空にして送る (#1501)", async () => {
    const onSubmit = mock((_: ItemFormValues) => {});
    const { container } = render(
      <ItemForm
        onSubmit={onSubmit}
        defaultValues={{ name: "牛乳", units: 1, content_amount: 1000, opened_remaining: 300 }}
      />,
      { wrapper },
    );
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ units: 1, opened_remaining: 300 });

    const units = container.querySelector("#units")!;
    await userEvent.clear(units);
    await userEvent.type(units, "0");
    fireEvent.submit(form);
    expect(onSubmit.mock.calls[1]?.[0]).toMatchObject({ units: 0, opened_remaining: null });
  });

  it("既存アイテム編集時は defaultValues.item_type が反映される", () => {
    const { getByRole } = render(
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ name: "洗剤", units: 1, item_type: "daily_goods" }}
      />,
      { wrapper },
    );
    expect(
      getByRole("button", { name: i18n.t("items:itemTypeDailyGoods") }).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
  });
});

const emptyValues = () => ({
  name: "",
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
  minimum_stock: null,
  unit_price: null,
  auto_reorder: false,
  reorder_threshold: null,
  pin_x: null,
  pin_y: null,
});

describe("ItemForm — 続けてバーコードを読み取る (#1544)", () => {
  const milk: BarcodeLookupResult = {
    product: { name: "牛乳" },
    source: "db",
    itemDefaults: { content_amount: 1000, content_unit: "mL", notes: "低脂肪", unit_price: 200 },
  };
  let lookupSpy: ReturnType<typeof spyOn>;
  let scannerSpy: ReturnType<typeof spyOn>;
  let code = "";
  let results: Record<string, BarcodeLookupResult> = {};

  beforeEach(() => {
    lookupSpy = spyOn(useBarcodeLookupModule, "useBarcodeLookup").mockImplementation(() => ({
      lookup: async (barcode: string) => results[barcode] ?? { product: null, source: null },
      isLoading: false,
      error: null,
    }));
    scannerSpy = spyOn(BarcodeScannerModule, "BarcodeScanner").mockImplementation((({
      onScan,
    }: {
      onScan: (barcode: string) => void;
    }) => (
      <button type="button" data-testid="scan" onClick={() => onScan(code)}>
        scan
      </button>
    )) as unknown as typeof BarcodeScannerModule.BarcodeScanner);
  });
  afterEach(() => {
    lookupSpy.mockRestore();
    scannerSpy.mockRestore();
  });

  const scan = async (view: ReturnType<typeof render>, barcode: string) => {
    code = barcode;
    fireEvent.click(view.getByRole("button", { name: i18n.t("items:scanBarcode") }));
    fireEvent.click(await view.findByTestId("scan"));
    await waitFor(() =>
      expect((view.container.querySelector("#barcode") as HTMLInputElement).value).toBe(barcode),
    );
    await act(async () => {});
  };
  const field = (view: ReturnType<typeof render>, id: string) =>
    (view.container.querySelector(`#${id}`) as HTMLInputElement).value;

  it("前の商品から自動で入った値を消す", async () => {
    results = { A: milk, B: { product: { name: "電池" }, source: "api" } };
    const view = render(<ItemForm onSubmit={() => {}} prefillFromBarcode />, { wrapper });
    await scan(view, "A");
    expect(field(view, "notes")).toBe("低脂肪");
    await scan(view, "B");
    expect(field(view, "name")).toBe("電池");
    expect(field(view, "notes")).toBe("");
    expect(field(view, "unit_price")).toBe("");
    expect(field(view, "content_amount")).toBe("1");
  });

  it("見つからない商品では品名も消し、自分で入力した値は残す", async () => {
    results = { A: milk };
    const view = render(<ItemForm onSubmit={() => {}} prefillFromBarcode />, { wrapper });
    await scan(view, "A");
    const price = view.container.querySelector("#unit_price") as HTMLInputElement;
    await userEvent.clear(price);
    await userEvent.type(price, "300");
    await scan(view, "C");
    expect(field(view, "name")).toBe("");
    expect(field(view, "notes")).toBe("");
    expect(field(view, "unit_price")).toBe("300");
  });

  it("登録済みのアイテムでは、読み取っても商品名を置き換えない", async () => {
    results = { A: { product: { name: "【24本】おいしい牛乳 送料無料" }, source: "api" } };
    const view = render(
      <ItemForm onSubmit={() => {}} keepNameOnScan defaultValues={{ name: "牛乳" }} />,
      { wrapper },
    );
    await scan(view, "A");
    expect(field(view, "name")).toBe("牛乳");
    expect(field(view, "barcode")).toBe("A");
  });

  it("商品名が空なら、登録済みのアイテムでも読み取った名前を入れる", async () => {
    results = { A: { product: { name: "おいしい牛乳" }, source: "api" } };
    const view = render(<ItemForm onSubmit={() => {}} keepNameOnScan />, { wrapper });
    await scan(view, "A");
    expect(field(view, "name")).toBe("おいしい牛乳");
  });

  it("登録済みの写真があるときは、商品画像に置き換えない (#1594)", async () => {
    const product = { name: "牛乳", image_url: "https://example.com/shop.jpg" };
    results = { A: { product, source: "api" } };
    const onPendingImageUrlChange = mock((_url: string | null) => {});
    const form = (image_path: string) => (
      <ItemForm
        onSubmit={() => {}}
        defaultValues={{ name: "牛乳", image_path }}
        onPendingImageUrlChange={onPendingImageUrlChange}
      />
    );
    const withPhoto = render(form("h1/mine.webp"), { wrapper });
    await scan(withPhoto, "A");
    expect(onPendingImageUrlChange).not.toHaveBeenCalledWith(product.image_url);
    withPhoto.unmount();

    const withoutPhoto = render(form(""), { wrapper });
    await scan(withoutPhoto, "A");
    expect(onPendingImageUrlChange).toHaveBeenCalledWith(product.image_url);
  });
});
