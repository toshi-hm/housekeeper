/**
 * useHousehold.ts の取得系（世帯詳細・現在の世帯 ID）と招待コードの発行・利用を検証する。
 * 管理系 RPC（rename / remove / display name）とキャッシュ破棄は useHousehold.test.ts 側。
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createElement, type ReactNode } from "react";

interface SupabaseResponse {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

interface Call {
  method: string;
  args: unknown[];
}

type Resolver = (table: string, calls: Call[]) => SupabaseResponse;

let resolver: Resolver = () => ({ data: null, error: null });
let callLog: Array<{ table: string } & Call> = [];
let user: { id: string } | null = { id: "user-1" };

const makeBuilder = (table: string) => {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  const chain =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      callLog.push({ table, method, args });
      return builder;
    };
  const resolve = () => Promise.resolve(resolver(table, calls));
  Object.assign(builder, {
    select: chain("select"),
    insert: chain("insert"),
    eq: chain("eq"),
    order: chain("order"),
    single: resolve,
    maybeSingle: resolve,
    then: (onFulfilled: (v: SupabaseResponse) => unknown, onRejected?: (e: unknown) => unknown) =>
      resolve().then(onFulfilled, onRejected),
  });
  return builder;
};

const fromMock = mock((table: string) => makeBuilder(table));
const getUserMock = mock(() => Promise.resolve({ data: { user }, error: null }));
const rpcMock = mock((fn: string, args: Record<string, unknown>): Promise<SupabaseResponse> =>
  Promise.resolve({ data: [{ household_id: `${fn}:${String(args.p_code)}` }], error: null }),
);

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock, rpc: rpcMock, auth: { getUser: getUserMock } },
}));

const {
  HouseholdInviteError,
  useCreateHouseholdInvite,
  useCurrentHouseholdId,
  useHousehold,
  useRedeemHouseholdInvite,
} = await import("@/hooks/useHousehold");
const { persister } = await import("@/lib/queryClient");

const MEMBERSHIP = { household_id: "hh-1" };
const HOUSEHOLD = { id: "hh-1", name: "Home" };
const MEMBERS = [{ household_id: "hh-1", user_id: "user-1" }];

/** 世帯詳細の取得を成功させる既定の resolver。テーブル単位で上書きできる。 */
const householdResolver =
  (overrides: Partial<Record<string, SupabaseResponse>> = {}): Resolver =>
  (table, calls) => {
    const isMembershipLookup = calls.some(
      (c) => c.method === "select" && c.args[0] === "household_id",
    );
    const key = table === "household_members" && isMembershipLookup ? "membership" : table;
    const override = overrides[key];
    if (override) return override;
    switch (key) {
      case "membership":
        return { data: MEMBERSHIP, error: null };
      case "households":
        return { data: HOUSEHOLD, error: null };
      case "household_members":
        return { data: MEMBERS, error: null };
      case "household_invites":
        return { data: [], error: null };
      default:
        return { data: null, error: null };
    }
  };

const makeClient = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  return { queryClient, wrapper };
};

let removeClientSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  callLog = [];
  user = { id: "user-1" };
  resolver = householdResolver();
  fromMock.mockClear();
  getUserMock.mockClear();
  rpcMock.mockClear();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  removeClientSpy = spyOn(persister, "removeClient").mockResolvedValue(undefined);
});

afterEach(() => {
  removeClientSpy.mockRestore();
});

describe("useHousehold", () => {
  test("所属世帯・メンバー・招待をまとめて返し、招待の期限切れを判定する", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    resolver = householdResolver({
      household_invites: {
        data: [
          { id: "inv-old", code: "AAAAAAAA", expires_at: past },
          { id: "inv-new", code: "BBBBBBBB", expires_at: future },
        ],
        error: null,
      },
    });
    const { wrapper } = makeClient();

    const { result } = renderHook(() => useHousehold(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.household).toEqual(HOUSEHOLD as never);
    expect(result.current.data?.members).toEqual(MEMBERS as never);
    expect(result.current.data?.currentUserId).toBe("user-1");
    expect(result.current.data?.invites.map((i) => [i.id, i.isExpired])).toEqual([
      ["inv-old", true],
      ["inv-new", false],
    ]);
    // 所属世帯 ID で絞り込み、メンバーは参加順・招待は新しい順に並べる
    expect(callLog).toContainEqual({
      table: "household_members",
      method: "eq",
      args: ["user_id", "user-1"],
    });
    expect(callLog).toContainEqual({ table: "households", method: "eq", args: ["id", "hh-1"] });
    expect(callLog).toContainEqual({
      table: "household_members",
      method: "order",
      args: ["joined_at", { ascending: true }],
    });
    expect(callLog).toContainEqual({
      table: "household_invites",
      method: "order",
      args: ["created_at", { ascending: false }],
    });
  });

  test("メンバー・招待が null でも空配列として扱う", async () => {
    resolver = householdResolver({
      household_members: { data: null, error: null },
      household_invites: { data: null, error: null },
    });
    const { wrapper } = makeClient();

    const { result } = renderHook(() => useHousehold(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.members).toEqual([]);
    expect(result.current.data?.invites).toEqual([]);
  });

  test("未認証ならエラーにし、世帯テーブルへ問い合わせない", async () => {
    user = null;
    const { wrapper } = makeClient();

    const { result } = renderHook(() => useHousehold(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Not authenticated");
    expect(fromMock).not.toHaveBeenCalled();
  });

  test("所属行が無いときは membership missing エラーにする", async () => {
    resolver = householdResolver({ membership: { data: null, error: null } });
    const { wrapper } = makeClient();

    const { result } = renderHook(() => useHousehold(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Household membership is missing");
  });

  test.each(["membership", "households", "household_members", "household_invites"])(
    "%s の取得エラーはそのまま伝える",
    async (key) => {
      resolver = householdResolver({ [key]: { data: null, error: { message: `${key} failed` } } });
      const { wrapper } = makeClient();

      const { result } = renderHook(() => useHousehold(), { wrapper });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error?.message).toBe(`${key} failed`);
    },
  );
});

describe("useCurrentHouseholdId", () => {
  test("所属世帯の ID を返す", async () => {
    const { wrapper } = makeClient();

    const { result } = renderHook(() => useCurrentHouseholdId(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBe("hh-1");
  });

  test("所属行が無いときはエラーにする", async () => {
    resolver = householdResolver({ membership: { data: null, error: null } });
    const { wrapper } = makeClient();

    const { result } = renderHook(() => useCurrentHouseholdId(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Household membership is missing");
  });

  test("未認証ならエラーにする", async () => {
    user = null;
    const { wrapper } = makeClient();

    const { result } = renderHook(() => useCurrentHouseholdId(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Not authenticated");
  });
});

describe("useCreateHouseholdInvite", () => {
  const seedHousehold = (queryClient: QueryClient) =>
    queryClient.setQueryData(["household"], {
      household: HOUSEHOLD,
      members: MEMBERS,
      invites: [],
      currentUserId: "user-1",
    });

  test("世帯が未読み込みなら発行しない", async () => {
    const { wrapper } = makeClient();
    const { result } = renderHook(() => useCreateHouseholdInvite(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow("Household is not loaded");
    });
    expect(fromMock).not.toHaveBeenCalled();
  });

  test("24 時間有効な 8 文字のコードを発行し、世帯キャッシュを無効化する", async () => {
    const inserted: Array<Record<string, unknown>> = [];
    resolver = (table, calls) => {
      const insert = calls.find((c) => c.method === "insert");
      if (table === "household_invites" && insert) {
        inserted.push(insert.args[0] as Record<string, unknown>);
        return { data: { id: "inv-1" }, error: null };
      }
      return { data: null, error: null };
    };
    const { queryClient, wrapper } = makeClient();
    seedHousehold(queryClient);
    const invalidate = spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useCreateHouseholdInvite(), { wrapper });

    const before = Date.now();
    await act(async () => {
      await expect(result.current.mutateAsync()).resolves.toEqual({ id: "inv-1" } as never);
    });

    expect(inserted).toHaveLength(1);
    const row = inserted[0]!;
    expect(row.household_id).toBe("hh-1");
    expect(row.created_by).toBe("user-1");
    // 紛らわしい文字（0/O/1/I）を含まない英数字 8 文字
    expect(row.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const ttl = Date.parse(String(row.expires_at)) - before;
    expect(ttl).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
    expect(ttl).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 1000);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["household"] });
  });

  test("コード重複（23505）は作り直して再試行する", async () => {
    let attempts = 0;
    resolver = (table, calls) => {
      if (table === "household_invites" && calls.some((c) => c.method === "insert")) {
        attempts += 1;
        return attempts < 3
          ? { data: null, error: { code: "23505", message: "duplicate" } }
          : { data: { id: "inv-3" }, error: null };
      }
      return { data: null, error: null };
    };
    const { queryClient, wrapper } = makeClient();
    seedHousehold(queryClient);
    const { result } = renderHook(() => useCreateHouseholdInvite(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync()).resolves.toEqual({ id: "inv-3" } as never);
    });
    expect(attempts).toBe(3);
  });

  test("重複が 3 回続いたら諦めてエラーを返す", async () => {
    let attempts = 0;
    resolver = () => {
      attempts += 1;
      return { data: null, error: { code: "23505", message: "duplicate" } };
    };
    const { queryClient, wrapper } = makeClient();
    seedHousehold(queryClient);
    const { result } = renderHook(() => useCreateHouseholdInvite(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toMatchObject({ code: "23505" });
    });
    expect(attempts).toBe(3);
  });

  test("重複以外のエラーは再試行せずに返す", async () => {
    let attempts = 0;
    resolver = () => {
      attempts += 1;
      return { data: null, error: { code: "42501", message: "rls" } };
    };
    const { queryClient, wrapper } = makeClient();
    seedHousehold(queryClient);
    const { result } = renderHook(() => useCreateHouseholdInvite(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toMatchObject({ code: "42501" });
    });
    expect(attempts).toBe(1);
  });
});

describe("useRedeemHouseholdInvite", () => {
  const redeem = async (input: { code: string; confirmPersonalDataInaccessible: boolean }) => {
    const { queryClient, wrapper } = makeClient();
    const { result } = renderHook(() => useRedeemHouseholdInvite(), { wrapper });
    let outcome: { value?: string; error?: unknown } = {};
    await act(async () => {
      try {
        outcome = { value: await result.current.mutateAsync(input) };
      } catch (error) {
        outcome = { error };
      }
    });
    return { ...outcome, queryClient };
  };

  test("前後の空白を除き大文字にしたコードで RPC を呼び、世帯 ID を返す", async () => {
    rpcMock.mockImplementationOnce(() =>
      Promise.resolve({ data: [{ household_id: "hh-2", error_code: null }], error: null }),
    );

    const { value } = await redeem({ code: "  abcd2345 ", confirmPersonalDataInaccessible: true });

    expect(value).toBe("hh-2");
    expect(rpcMock).toHaveBeenCalledWith("redeem_household_invite", {
      p_code: "ABCD2345",
      p_confirm_personal_data_inaccessible: true,
    });
  });

  test("参加後はキャッシュを破棄して旧世帯のデータを残さない", async () => {
    rpcMock.mockImplementationOnce(() =>
      Promise.resolve({ data: [{ household_id: "hh-2", error_code: null }], error: null }),
    );
    const { queryClient, wrapper } = makeClient();
    queryClient.setQueryData(["items"], [{ id: "old-item" }]);
    const { result } = renderHook(() => useRedeemHouseholdInvite(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ code: "ABCD2345", confirmPersonalDataInaccessible: true });
    });

    expect(queryClient.getQueryData(["items"])).toBeUndefined();
    expect(removeClientSpy).toHaveBeenCalled();
  });

  test("個人データが見えなくなることへの同意が無ければ RPC を呼ばずに HK006", async () => {
    const { error } = await redeem({ code: "ABCD2345", confirmPersonalDataInaccessible: false });

    expect(error).toBeInstanceOf(HouseholdInviteError);
    expect((error as InstanceType<typeof HouseholdInviteError>).code).toBe("HK006");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  test.each(["ABC", "ABCD-2345", "A".repeat(33), ""])(
    "形式が不正なコード %p は RPC を呼ばずに HK006",
    async (code) => {
      const { error } = await redeem({ code, confirmPersonalDataInaccessible: true });

      expect((error as InstanceType<typeof HouseholdInviteError>).code).toBe("HK006");
      expect(rpcMock).not.toHaveBeenCalled();
    },
  );

  test.each(["HK007", "HK008", "HK009"] as const)(
    "サーバーの既知エラー %s はそのコードで返す",
    async (code) => {
      rpcMock.mockImplementationOnce(() =>
        Promise.resolve({ data: [{ household_id: null, error_code: code }], error: null }),
      );

      const { error } = await redeem({ code: "ABCD2345", confirmPersonalDataInaccessible: true });

      expect(error).toBeInstanceOf(HouseholdInviteError);
      expect((error as InstanceType<typeof HouseholdInviteError>).code).toBe(code);
    },
  );

  test("未知のエラーコードや結果なしは HK006 にまとめる", async () => {
    rpcMock.mockImplementationOnce(() =>
      Promise.resolve({ data: [{ household_id: null, error_code: "HK999" }], error: null }),
    );
    const unknown = await redeem({ code: "ABCD2345", confirmPersonalDataInaccessible: true });
    expect((unknown.error as InstanceType<typeof HouseholdInviteError>).code).toBe("HK006");

    rpcMock.mockImplementationOnce(() => Promise.resolve({ data: [], error: null }));
    const empty = await redeem({ code: "ABCD2345", confirmPersonalDataInaccessible: true });
    expect((empty.error as InstanceType<typeof HouseholdInviteError>).code).toBe("HK006");
  });

  test("RPC 自体のエラーはそのまま返し、キャッシュは破棄しない", async () => {
    rpcMock.mockImplementationOnce(() =>
      Promise.resolve({ data: null, error: { message: "network" } }),
    );

    const { error } = await redeem({ code: "ABCD2345", confirmPersonalDataInaccessible: true });

    expect(error).toMatchObject({ message: "network" });
    expect(removeClientSpy).not.toHaveBeenCalled();
  });
});
