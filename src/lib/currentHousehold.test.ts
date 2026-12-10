import { beforeEach, describe, expect, mock, test } from "bun:test";

interface Result {
  data: { household_id: string | null } | null;
  error: { message: string } | null;
}

let result: Result = { data: null, error: null };
const eqMock = mock<(col: string, val: string) => { single: () => Promise<Result> }>(() => ({
  single: () => Promise.resolve(result),
}));
const selectMock = mock<(cols: string) => { eq: typeof eqMock }>(() => ({ eq: eqMock }));
const fromMock = mock<(table: string) => { select: typeof selectMock }>(() => ({
  select: selectMock,
}));

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock },
}));

const { getCurrentHouseholdId } = await import("./currentHousehold");

describe("getCurrentHouseholdId", () => {
  beforeEach(() => {
    result = { data: null, error: null };
    fromMock.mockClear();
    selectMock.mockClear();
    eqMock.mockClear();
  });

  test("ユーザーの household_id を household_members から取得する", async () => {
    result = { data: { household_id: "h1" }, error: null };
    await expect(getCurrentHouseholdId("u1")).resolves.toBe("h1");
    expect(fromMock).toHaveBeenCalledWith("household_members");
    expect(selectMock).toHaveBeenCalledWith("household_id");
    expect(eqMock).toHaveBeenCalledWith("user_id", "u1");
  });

  test("Supabase のエラーメッセージで throw する", async () => {
    result = { data: null, error: { message: "boom" } };
    await expect(getCurrentHouseholdId("u1")).rejects.toThrow("boom");
  });

  test("household_id が無い場合は所属なしエラーを投げる", async () => {
    result = { data: { household_id: null }, error: null };
    await expect(getCurrentHouseholdId("u1")).rejects.toThrow("Household membership not found");
  });
});
