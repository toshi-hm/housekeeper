import { render, within } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import type { ConsumptionSpeedRankingEntry } from "../../hooks/useStats";
import i18n from "../../lib/i18n";
import { ConsumptionSpeedRanking } from "./ConsumptionSpeedRanking";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

const entry = (
  overrides: Partial<ConsumptionSpeedRankingEntry> & Pick<ConsumptionSpeedRankingEntry, "itemId">,
): ConsumptionSpeedRankingEntry => ({
  name: overrides.itemId,
  dailyRate: 1,
  unit: "個",
  logCount: 1,
  trend: "steady",
  ...overrides,
});

const bodyRows = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("tbody tr")) as HTMLElement[];

describe("ConsumptionSpeedRanking", () => {
  it("shows the empty state instead of a table when there is no data", () => {
    const { container, queryByRole } = render(<ConsumptionSpeedRanking ranking={[]} />, {
      wrapper,
    });
    expect(queryByRole("table")).toBeNull();
    expect(container.textContent).toBe(i18n.t("stats:noData"));
  });

  it("renders one row per entry with the name and daily rate with its unit", () => {
    const { container, getByRole } = render(
      <ConsumptionSpeedRanking
        ranking={[
          entry({ itemId: "a", name: "牛乳", dailyRate: 0.5, unit: "本" }),
          entry({ itemId: "b", name: "卵", dailyRate: 2, unit: "個" }),
        ]}
      />,
      { wrapper },
    );
    expect(getByRole("table")).toBeTruthy();
    const rows = bodyRows(container);
    expect(rows).toHaveLength(2);
    const firstCells = within(rows[0]!).getAllByRole("cell");
    expect(firstCells[0]?.textContent).toBe("牛乳");
    expect(firstCells[1]?.textContent).toBe("0.5 本");
  });

  it("shows at most `limit` rows, keeping the given order", () => {
    const ranking = Array.from({ length: 5 }, (_, i) => entry({ itemId: `item-${i}` }));
    const { container } = render(<ConsumptionSpeedRanking ranking={ranking} limit={3} />, {
      wrapper,
    });
    const names = bodyRows(container).map((r) => within(r).getAllByRole("cell")[0]?.textContent);
    expect(names).toEqual(["item-0", "item-1", "item-2"]);
  });

  it("defaults to 8 rows when no limit is given", () => {
    const ranking = Array.from({ length: 10 }, (_, i) => entry({ itemId: `item-${i}` }));
    const { container } = render(<ConsumptionSpeedRanking ranking={ranking} />, { wrapper });
    expect(bodyRows(container)).toHaveLength(8);
  });

  it("labels each trend with its own translated badge text", () => {
    const trends: ConsumptionSpeedRankingEntry["trend"][] = [
      "accelerating",
      "decelerating",
      "steady",
      "insufficient-data",
    ];
    const { container } = render(
      <ConsumptionSpeedRanking ranking={trends.map((trend) => entry({ itemId: trend, trend }))} />,
      { wrapper },
    );
    const badgeTexts = bodyRows(container).map(
      (r) => within(r).getAllByRole("cell")[2]?.textContent,
    );
    expect(badgeTexts).toEqual([
      i18n.t("stats:trend.accelerating"),
      i18n.t("stats:trend.decelerating"),
      i18n.t("stats:trend.steady"),
      i18n.t("stats:trend.insufficientData"),
    ]);
    // 翻訳漏れ（キーがそのまま出る）が無いこと
    for (const text of badgeTexts) expect(text).not.toContain("trend.");
    expect(new Set(badgeTexts).size).toBe(4);
  });

  it("割り切れないペースは小数第2位までに丸め、ごく小さい値も0にしない", () => {
    const { container } = render(
      <ConsumptionSpeedRanking
        ranking={[
          entry({ itemId: "a", dailyRate: 0.6666666667, unit: "個" }),
          entry({ itemId: "b", dailyRate: 0.0033333333, unit: "kg" }),
        ]}
      />,
      { wrapper },
    );
    const rates = bodyRows(container).map((r) => within(r).getAllByRole("cell")[1]?.textContent);
    expect(rates).toEqual(["0.67 個", "0.01 kg"]);
  });
});
