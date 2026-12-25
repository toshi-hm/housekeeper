import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { FreezingEvent } from "@/hooks/useLotFreezing";
import i18n from "@/lib/i18n";
import { expectNoA11yViolations } from "@/test/a11y";
import type { Item, ItemLot } from "@/types/item";

const mutate = mock(() => {});
const refetch = mock(() => {});
let isPending = false;
let historyError = false;
let historyData: FreezingEvent[] = [];
mock.module("@/hooks/useLotFreezing", () => ({
  useSetLotFreezing: () => ({ mutate, isPending }),
  useFreezingEvents: () => ({ data: historyData, isError: historyError, refetch }),
}));
const { LotFreezingControls } = await import("./LotFreezingControls");
const item: Item = {
  id: "item-1",
  user_id: "user-1",
  name: "Bread",
  units: 1,
  content_amount: 1,
  content_unit: "個",
  created_at: "2020-01-01T00:00:00Z",
  updated_at: "2020-01-01T00:00:00Z",
};
const lot: ItemLot = {
  id: "lot-1",
  item_id: item.id,
  user_id: item.user_id,
  units: 1,
  expiry_date: "2020-01-01",
  created_at: item.created_at,
  updated_at: item.updated_at,
};
beforeEach(() => {
  mutate.mockClear();
  refetch.mockClear();
  isPending = false;
  historyError = false;
  historyData = [];
});

describe("LotFreezingControls", () => {
  test("freezes with category estimates and per-operation overrides", async () => {
    const category = {
      id: "c",
      user_id: item.user_id,
      name: "Bread",
      freeze_days: 14,
      thaw_days: 1,
      created_at: item.created_at,
      updated_at: item.updated_at,
    };
    const { getAllByRole, getByRole } = render(
      <LotFreezingControls item={item} lot={lot} category={category} />,
    );
    const fields = getAllByRole("spinbutton");
    expect((fields[0] as HTMLInputElement).value).toBe("14");
    await userEvent.clear(fields[0]!);
    await userEvent.type(fields[0]!, "7");
    fireEvent.click(getByRole("button"));
    expect(mutate).toHaveBeenCalledWith({
      lot,
      action: "frozen",
      freezeDays: 7,
      thawDays: 1,
      units: 1,
    });
  });
  test("uses category estimates that load after the lot, but keeps edited values", async () => {
    const category = {
      id: "c",
      user_id: item.user_id,
      name: "Bread",
      freeze_days: 14,
      thaw_days: 1,
      created_at: item.created_at,
      updated_at: item.updated_at,
    };
    const { getAllByRole, rerender } = render(<LotFreezingControls item={item} lot={lot} />);
    const freezeDays = () => (getAllByRole("spinbutton")[0] as HTMLInputElement).value;
    expect(freezeDays()).toBe("30");
    rerender(<LotFreezingControls item={item} lot={lot} category={category} />);
    expect(freezeDays()).toBe("14");
    await userEvent.clear(getAllByRole("spinbutton")[0]!);
    await userEvent.type(getAllByRole("spinbutton")[0]!, "7");
    rerender(
      <LotFreezingControls item={item} lot={lot} category={{ ...category, freeze_days: 21 }} />,
    );
    expect(freezeDays()).toBe("7");
  });
  test("thaws a frozen lot without clearing its freezing timestamp", () => {
    const frozen = {
      ...lot,
      frozen_at: "2020-01-01T00:00:00Z",
      freeze_days: 14,
      thaw_days: 2,
      effective_expiry_date: "2020-01-15",
    };
    const { getByRole, getAllByRole, container } = render(
      <LotFreezingControls item={item} lot={frozen} />,
    );
    expect(getAllByRole("spinbutton")).toHaveLength(1);
    expect(container.textContent).toContain("2020-01-15");
    fireEvent.click(getByRole("button"));
    expect(mutate).toHaveBeenCalledWith({
      lot: frozen,
      action: "thawed",
      freezeDays: 14,
      thawDays: 2,
      units: 1,
    });
  });
  test("selects all units by default and lets the user choose fewer", async () => {
    const pack = { ...lot, units: 5, opened_remaining: 0.5 };
    const { getAllByRole, getByRole, container } = render(
      <LotFreezingControls item={item} lot={pack} />,
    );
    const units = getAllByRole("spinbutton")[0] as HTMLInputElement;
    expect(units.value).toBe("5");
    expect(container.textContent).toContain(i18n.t("items:freezingUnitsOpened"));
    await userEvent.clear(units);
    await userEvent.type(units, "6");
    expect((getByRole("button") as HTMLButtonElement).disabled).toBe(true);
    await userEvent.clear(units);
    await userEvent.type(units, "2");
    expect(container.textContent).toContain(i18n.t("items:freezingUnitsRest", { rest: 3 }));
    fireEvent.click(getByRole("button"));
    expect(mutate).toHaveBeenCalledWith({
      lot: pack,
      action: "frozen",
      freezeDays: 30,
      thawDays: 2,
      units: 2,
    });
    await expectNoA11yViolations(container);
  });
  test("blocks invalid input and pending actions", () => {
    isPending = true;
    const { getByRole } = render(<LotFreezingControls item={item} lot={lot} />);
    expect((getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  });
  test("invalid input disables the operation without silently replacing the estimate", async () => {
    const { getAllByRole, getByRole } = render(<LotFreezingControls item={item} lot={lot} />);
    await userEvent.clear(getAllByRole("spinbutton")[0]!);
    await userEvent.type(getAllByRole("spinbutton")[0]!, "0");
    expect((getByRole("button") as HTMLButtonElement).disabled).toBe(true);
    expect(mutate).not.toHaveBeenCalled();
  });
  test("shows recorded history even when a lot is depleted", () => {
    historyData = [
      {
        id: "e1",
        lot_id: lot.id,
        origin_lot_id: null,
        household_id: "h1",
        item_name: item.name,
        action: "frozen",
        occurred_at: "2020-01-01T00:00:00Z",
        original_expiry_date: lot.expiry_date ?? null,
        effective_expiry_date: "2020-01-15",
        freeze_days: 14,
        thaw_days: 2,
      },
    ];
    const { container } = render(
      <LotFreezingControls
        item={item}
        lot={{ ...lot, units: 0, frozen_at: "2020-01-01T00:00:00Z" }}
      />,
    );
    expect(container.querySelector("details li")?.textContent).toContain("2020-01-15");
  });
  test("does not offer operations for depleted lots or daily goods", () => {
    const depleted = render(<LotFreezingControls item={item} lot={{ ...lot, units: 0 }} />);
    expect(depleted.queryByRole("button")).toBeNull();
    depleted.unmount();
    expect(
      render(<LotFreezingControls item={{ ...item, item_type: "daily_goods" }} lot={lot} />)
        .container.textContent,
    ).toBe("");
  });
  test("offers retry when history cannot be loaded", () => {
    historyError = true;
    const { getByRole } = render(<LotFreezingControls item={item} lot={{ ...lot, units: 0 }} />);
    expect(getByRole("alert")).toBeTruthy();
    fireEvent.click(getByRole("button"));
    expect(refetch).toHaveBeenCalled();
  });
  test("has no automatic accessibility violations", async () => {
    const { container } = render(<LotFreezingControls item={item} lot={lot} />);
    await expectNoA11yViolations(container);
  });
});
