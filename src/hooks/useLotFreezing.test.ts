import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { ItemLot } from "@/types/item";

const rpc = mock((): Promise<{ data: unknown; error: { code: string } | null }> =>
  Promise.resolve({ data: {}, error: null }),
);
mock.module("@/lib/supabase", () => ({ supabase: { rpc } }));
const { countRescuedLots, FREEZING_KEY, setLotFreezing } = await import("./useLotFreezing");
const { LOTS_KEY } = await import("./useItemLots");
const { ConcurrentUpdateError } = await import("@/lib/requireOnline");
const lot: ItemLot = {
  id: "lot-1",
  item_id: "item-1",
  user_id: "user-1",
  units: 1,
  expiry_date: "2020-01-01",
  created_at: "2020-01-01T00:00:00Z",
  updated_at: "2020-01-01T00:00:00Z",
};
beforeEach(() => rpc.mockClear());

describe("setLotFreezing", () => {
  test("sends the lot snapshot to the atomic RPC without rewriting original expiry", async () => {
    await setLotFreezing({ lot, action: "frozen", freezeDays: 14, thawDays: 1 });
    expect(rpc).toHaveBeenCalledWith("set_lot_freezing", {
      p_lot_id: lot.id,
      p_action: "frozen",
      p_expected_updated_at: lot.updated_at,
      p_freeze_days: 14,
      p_thaw_days: 1,
    });
  });
  test("rejects invalid estimates before any database request", async () => {
    await expect(
      setLotFreezing({ lot, action: "frozen", freezeDays: 0, thawDays: 2 }),
    ).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
  test("surfaces concurrent updates as a recoverable conflict", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "40001" } });
    await expect(
      setLotFreezing({ lot, action: "thawed", freezeDays: 14, thawDays: 2 }),
    ).rejects.toBeInstanceOf(ConcurrentUpdateError);
  });
  test("propagates RLS and server errors", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    await expect(
      setLotFreezing({ lot, action: "thawed", freezeDays: 14, thawDays: 2 }),
    ).rejects.toEqual({ code: "42501" });
  });
});

test("rescued food counts distinct frozen lots, including previously thawed lots", () => {
  expect(countRescuedLots([])).toBe(0);
  expect(
    countRescuedLots([
      { lot_id: "a", action: "frozen" },
      { lot_id: "a", action: "thawed" },
      { lot_id: "a", action: "frozen" },
      { lot_id: "b", action: "frozen" },
    ]),
  ).toBe(2);
});

test("lot changes from other devices also refresh the freezing history", async () => {
  const client = new QueryClient();
  client.setQueryData([...FREEZING_KEY, lot.id], []);
  await client.invalidateQueries({ queryKey: LOTS_KEY });
  expect(client.getQueryState([...FREEZING_KEY, lot.id])?.isInvalidated).toBe(true);
});
