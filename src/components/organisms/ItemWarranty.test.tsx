import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, mock, spyOn } from "bun:test";

import * as images from "@/hooks/useItemImage";
import * as photos from "@/hooks/useWarrantyPhoto";
import i18n from "@/lib/i18n";
import type { Item } from "@/types/item";

import { ItemWarranty } from "./ItemWarranty";

const item: Item = {
  id: "item",
  user_id: "user",
  name: "Vacuum",
  units: 1,
  content_amount: 1,
  content_unit: "個",
  created_at: "",
  updated_at: "",
  warranty_until: "2027-01-20",
  receipt_path: "receipt.png",
};
afterEach(() => mock.restore());

it("opens the signed receipt and deletes the correct photo", async () => {
  spyOn(images, "useSignedItemImage").mockImplementation(
    (path) =>
      ({
        data: path ? "https://example.com/receipt.png" : undefined,
        isError: false,
      }) as ReturnType<typeof images.useSignedItemImage>,
  );
  const mutateAsync = mock(async () => {});
  spyOn(photos, "useWarrantyPhoto").mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof photos.useWarrantyPhoto>);
  const { getByRole, getByText } = render(
    <QueryClientProvider client={new QueryClient()}>
      <ItemWarranty item={item} />
    </QueryClientProvider>,
  );
  expect(getByText("2027-01-20")).toBeDefined();
  const receipt = getByRole("group", { name: i18n.t("items:receiptPhoto") });
  expect(within(receipt).getByRole("link").getAttribute("href")).toBe(
    "https://example.com/receipt.png",
  );
  fireEvent.click(
    within(receipt).getByRole("button", {
      name: i18n.t("items:deleteWarrantyPhoto", { name: i18n.t("items:receiptPhoto") }),
    }),
  );
  // 元に戻せないため、確認してから消す（#1598）
  expect(mutateAsync).not.toHaveBeenCalled();
  fireEvent.click(getByRole("button", { name: i18n.t("common:cancel") }));
  expect(mutateAsync).not.toHaveBeenCalled();
  fireEvent.click(
    within(receipt).getByRole("button", {
      name: i18n.t("items:deleteWarrantyPhoto", { name: i18n.t("items:receiptPhoto") }),
    }),
  );
  fireEvent.click(getByRole("button", { name: i18n.t("common:delete") }));
  await waitFor(() =>
    expect(mutateAsync).toHaveBeenCalledWith({
      kind: "receipt",
      file: null,
      oldPath: "receipt.png",
    }),
  );
});

it("offers signed URL retry and reports a failed save", async () => {
  const refetch = mock(() => Promise.resolve());
  spyOn(images, "useSignedItemImage").mockReturnValue({
    data: undefined,
    isError: true,
    refetch,
  } as unknown as ReturnType<typeof images.useSignedItemImage>);
  spyOn(photos, "useWarrantyPhoto").mockReturnValue({
    mutateAsync: mock(() => Promise.reject(new Error("failed"))),
    isPending: false,
  } as unknown as ReturnType<typeof photos.useWarrantyPhoto>);
  const { getAllByRole, getByRole } = render(
    <QueryClientProvider client={new QueryClient()}>
      <ItemWarranty item={{ ...item, warranty_until: null }} />
    </QueryClientProvider>,
  );
  fireEvent.click(getAllByRole("button", { name: i18n.t("common:retry") })[0]!);
  expect(refetch).toHaveBeenCalled();
  fireEvent.click(
    getByRole("button", {
      name: i18n.t("items:deleteWarrantyPhoto", { name: i18n.t("items:receiptPhoto") }),
    }),
  );
  fireEvent.click(getByRole("button", { name: i18n.t("common:delete") }));
  await waitFor(() => expect(getAllByRole("alert").length).toBe(3));
});
