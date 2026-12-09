import { fireEvent, render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "../../lib/i18n";
import { AlreadyInStockBanner } from "./AlreadyInStockBanner";

// 他のテストファイルが言語を切り替えても文言が揺れないよう英語に固定する
let previousLanguage = i18n.language;
beforeAll(async () => {
  previousLanguage = i18n.language;
  await i18n.changeLanguage("en");
});
afterAll(async () => {
  await i18n.changeLanguage(previousLanguage);
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

const noop = () => {};

describe("AlreadyInStockBanner", () => {
  it("shows the units with the location when a location is given", () => {
    const { getByRole } = render(
      <AlreadyInStockBanner
        units={3}
        locationName="冷蔵庫"
        onAddNewLot={noop}
        onViewExisting={noop}
      />,
      { wrapper },
    );
    const status = getByRole("status");
    expect(status.textContent).toContain("This item is already in stock");
    expect(status.textContent).toContain("3 in stock at 冷蔵庫");
  });

  it("omits the location when it is not given", () => {
    const { getByRole } = render(
      <AlreadyInStockBanner units={2} onAddNewLot={noop} onViewExisting={noop} />,
      { wrapper },
    );
    expect(getByRole("status").textContent).toContain("2 in stock");
  });

  it("omits the expiry phrase when there is no expiry date", () => {
    const { getByRole } = render(
      <AlreadyInStockBanner units={1} onAddNewLot={noop} onViewExisting={noop} />,
      { wrapper },
    );
    expect(getByRole("status").textContent).not.toContain("（");
  });

  it("shows a future expiry phrase for a date ahead of today", () => {
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const iso = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, "0")}-${String(
      future.getDate(),
    ).padStart(2, "0")}`;
    const { getByRole } = render(
      <AlreadyInStockBanner units={1} expiryDate={iso} onAddNewLot={noop} onViewExisting={noop} />,
      { wrapper },
    );
    expect(getByRole("status").textContent).toContain("expires in about");
  });

  it("shows a past expiry phrase for a date before today", () => {
    const past = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const iso = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, "0")}-${String(
      past.getDate(),
    ).padStart(2, "0")}`;
    const { getByRole } = render(
      <AlreadyInStockBanner units={1} expiryDate={iso} onAddNewLot={noop} onViewExisting={noop} />,
      { wrapper },
    );
    expect(getByRole("status").textContent).toContain("expired about");
  });

  it("calls the matching callback for each button", () => {
    const onAddNewLot = mock(() => {});
    const onViewExisting = mock(() => {});
    const { getByRole } = render(
      <AlreadyInStockBanner units={1} onAddNewLot={onAddNewLot} onViewExisting={onViewExisting} />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: "Add as a new lot" }));
    expect(onAddNewLot).toHaveBeenCalledTimes(1);
    expect(onViewExisting).not.toHaveBeenCalled();
    fireEvent.click(getByRole("button", { name: "View / consume existing item" }));
    expect(onViewExisting).toHaveBeenCalledTimes(1);
  });
});
