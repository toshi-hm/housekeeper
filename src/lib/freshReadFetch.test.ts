import { describe, expect, mock, test } from "bun:test";

import { createFreshReadFetch, FRESH_READ_WINDOW_MS } from "./freshReadFetch";

const ITEMS = "https://example.supabase.co/rest/v1/items?select=*";

const setup = () => {
  const state = { updating: false, now: 1_000_000 };
  const fetchFn = mock((_input: RequestInfo | URL, _init?: RequestInit) =>
    Promise.resolve(new Response()),
  );
  const freshFetch = createFreshReadFetch({
    isUpdating: () => state.updating,
    fetchFn,
    now: () => state.now,
  });
  const cacheOf = async (input: RequestInfo | URL, init?: RequestInit) => {
    await freshFetch(input, init);
    return fetchFn.mock.calls.at(-1)![1]?.cache;
  };
  return { state, fetchFn, freshFetch, cacheOf };
};

describe("createFreshReadFetch (#1460)", () => {
  test("ふだんの読み取りは変えない", async () => {
    const { cacheOf } = setup();
    expect(await cacheOf(ITEMS, { method: "GET" })).toBeUndefined();
  });

  test("mutation の実行中の読み取りはキャッシュを使わず、元の指定も残す", async () => {
    const { state, cacheOf, fetchFn } = setup();
    state.updating = true;
    expect(await cacheOf(ITEMS, { method: "GET", headers: { apikey: "k" } })).toBe("no-store");
    expect(fetchFn.mock.calls[0]![1]?.headers).toEqual({ apikey: "k" });
    expect(await cacheOf(new Request(ITEMS))).toBe("no-store");
  });

  test("REST への書き込みからしばらくは、読み取りにキャッシュを使わない", async () => {
    const { state, cacheOf } = setup();
    expect(await cacheOf(ITEMS, { method: "PATCH" })).toBeUndefined();
    expect(await cacheOf(ITEMS)).toBe("no-store");
    state.now += FRESH_READ_WINDOW_MS;
    expect(await cacheOf(ITEMS)).toBeUndefined();
  });

  test("REST 以外（認証・Storage・Edge Functions）は対象にしない", async () => {
    const { state, cacheOf } = setup();
    await cacheOf("https://example.supabase.co/auth/v1/token", { method: "POST" });
    expect(await cacheOf(ITEMS)).toBeUndefined();
    state.updating = true;
    expect(await cacheOf("https://example.supabase.co/auth/v1/user")).toBeUndefined();
  });
});
