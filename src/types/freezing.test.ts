import { describe, expect, test } from "bun:test";

import { getLotEffectiveExpiry, isLotFrozen, type ItemLot, pickFefoConsumableLot } from "./item";

const lot: ItemLot = {
  id: "lot-1",
  item_id: "item-1",
  user_id: "user-1",
  units: 1,
  expiry_date: "2020-01-01",
  created_at: "2020-01-01T00:00:00Z",
  updated_at: "2020-01-01T00:00:00Z",
};

describe("effective lot expiry", () => {
  test("keeps the original expiry while using the generated frozen expiry", () => {
    const frozen = {
      ...lot,
      frozen_at: "2020-01-01T00:00:00Z",
      effective_expiry_date: "2020-01-31",
    };
    expect(getLotEffectiveExpiry(frozen)).toBe("2020-01-31");
    expect(frozen.expiry_date).toBe("2020-01-01");
    expect(isLotFrozen(frozen)).toBe(true);
    expect(isLotFrozen({ ...frozen, thawed_at: "2020-01-02T00:00:00Z" })).toBe(false);
  });
  test("supports old persisted caches but respects an explicitly absent effective date", () => {
    expect(getLotEffectiveExpiry(lot)).toBe("2020-01-01");
    expect(getLotEffectiveExpiry({ ...lot, effective_expiry_date: null })).toBeNull();
  });
  test("FEFO uses the effective dates in a mixed frozen and fresh inventory", () => {
    const frozen = { ...lot, effective_expiry_date: "2020-02-01" };
    const fresh = { ...lot, id: "fresh", expiry_date: "2020-01-20" };
    expect(pickFefoConsumableLot([frozen, fresh], 1)?.id).toBe("fresh");
    expect(pickFefoConsumableLot([{ ...fresh, units: 0 }, frozen], 1)?.id).toBe(lot.id);
  });
});
