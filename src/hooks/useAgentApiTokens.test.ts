import { beforeEach, describe, expect, mock, test } from "bun:test";

interface SupabaseResponse {
  data: unknown;
  error: unknown;
}

let callLog: Array<{ table: string; method: string; args: unknown[] }> = [];
let tableResponse: SupabaseResponse = { data: [], error: null };
let rpcResponse: SupabaseResponse = { data: null, error: null };

const makeBuilder = (table: string) => {
  const builder: Record<string, unknown> = {};
  const chainMethod =
    (method: string) =>
    (...args: unknown[]) => {
      callLog.push({ table, method, args });
      return builder;
    };
  Object.assign(builder, {
    select: chainMethod("select"),
    eq: chainMethod("eq"),
    is: chainMethod("is"),
    order: chainMethod("order"),
    update: chainMethod("update"),
    then: (resolve: (v: SupabaseResponse) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(tableResponse).then(resolve, reject),
  });
  return builder;
};

const fromMock = mock((table: string) => makeBuilder(table));
const rpcMock = mock((fn: string, args: unknown) => {
  callLog.push({ table: `rpc:${fn}`, method: "rpc", args: [args] });
  return Promise.resolve(rpcResponse);
});

// 他のテストファイルが @/lib/requireOnline を no-op に差し替えたまま残すことがある
// （bun の mock.module はファイルをまたいで残る）ため、このファイル用に制御できる実装を置く。
let isOnline = true;
class TestOfflineError extends Error {
  readonly isOffline = true;
  constructor() {
    super("You are offline");
  }
}
mock.module("@/lib/requireOnline", () => ({
  OfflineError: TestOfflineError,
  ConcurrentUpdateError: class ConcurrentUpdateError extends Error {},
  FloorPlanConflictError: class FloorPlanConflictError extends Error {},
  requireOnline: () => {
    if (!isOnline) throw new TestOfflineError();
  },
}));

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock, rpc: rpcMock },
}));

const { createAgentApiToken, fetchAgentApiTokens, revokeAgentApiToken, AGENT_API_TOKENS_KEY } =
  await import("@/hooks/useAgentApiTokens");

const setOnline = (online: boolean) => {
  isOnline = online;
};

beforeEach(() => {
  callLog = [];
  tableResponse = { data: [], error: null };
  rpcResponse = { data: null, error: null };
  setOnline(true);
});

describe("AGENT_API_TOKENS_KEY", () => {
  test("クエリキー", () => {
    expect(AGENT_API_TOKENS_KEY).toEqual(["agent-api-tokens"]);
  });
});

describe("fetchAgentApiTokens", () => {
  test("token_hash を含まない列を明示して新しい順に取得する", async () => {
    const tokens = [
      {
        id: "t1",
        name: "Muse",
        token_prefix: "hkp_AbCd",
        last_used_at: null,
        revoked_at: null,
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    tableResponse = { data: tokens, error: null };

    const result = await fetchAgentApiTokens();

    expect(result).toEqual(tokens);
    const select = callLog.find((c) => c.method === "select");
    expect(select?.args[0]).toBe("id, name, token_prefix, last_used_at, revoked_at, created_at");
    expect(String(select?.args[0])).not.toContain("token_hash");
    expect(callLog).toContainEqual({
      table: "agent_api_tokens",
      method: "order",
      args: ["created_at", { ascending: false }],
    });
  });

  test("エラーなら throw", async () => {
    tableResponse = { data: null, error: { message: "denied" } };
    await expect(fetchAgentApiTokens()).rejects.toThrow("denied");
  });
});

describe("createAgentApiToken", () => {
  test("名前を trim して RPC を呼び、平文トークンを返す", async () => {
    rpcResponse = {
      data: { id: "t1", token: "hkp_fake-key-for-tests", token_prefix: "hkp_secr" },
      error: null,
    };

    const result = await createAgentApiToken("  Muse ");

    expect(result).toEqual({ id: "t1", token: "hkp_fake-key-for-tests", token_prefix: "hkp_secr" });
    expect(callLog).toEqual([
      { table: "rpc:create_agent_api_token", method: "rpc", args: [{ p_name: "Muse" }] },
    ]);
  });

  test("想定外の戻り値なら throw", async () => {
    rpcResponse = { data: { id: "t1" }, error: null };
    await expect(createAgentApiToken("Muse")).rejects.toThrow("Unexpected");
  });

  test("RPC エラーなら throw", async () => {
    rpcResponse = { data: null, error: { message: "mfa verification required" } };
    await expect(createAgentApiToken("Muse")).rejects.toThrow("mfa verification required");
  });

  test("オフラインなら RPC を呼ばない", async () => {
    setOnline(false);
    await expect(createAgentApiToken("Muse")).rejects.toThrow("You are offline");
    expect(callLog).toEqual([]);
  });
});

describe("revokeAgentApiToken", () => {
  test("未失効のトークンだけ revoked_at を設定する", async () => {
    await revokeAgentApiToken("t1");

    const update = callLog.find((c) => c.method === "update");
    const patch = update?.args[0] as { revoked_at?: unknown } | undefined;
    expect(typeof patch?.revoked_at).toBe("string");
    expect(callLog).toContainEqual({ table: "agent_api_tokens", method: "eq", args: ["id", "t1"] });
    expect(callLog).toContainEqual({
      table: "agent_api_tokens",
      method: "is",
      args: ["revoked_at", null],
    });
  });

  test("エラーなら throw", async () => {
    tableResponse = { data: null, error: { message: "denied" } };
    await expect(revokeAgentApiToken("t1")).rejects.toThrow("denied");
  });
});
