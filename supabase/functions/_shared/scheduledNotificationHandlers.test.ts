import assert from "node:assert/strict";
import { handler as expiryHandler } from "../send-expiry-notifications/index.ts";
import { handler as lowStockHandler } from "../send-low-stock-notifications/index.ts";
import type { NotificationHandlerDependencies } from "./scheduledNotificationRetry.ts";

type Row = Record<string, unknown>;
type Attempt = { keys: string[]; hour: number; state: "in_flight" | "failed" | "completed" };

// Synthetic transport and PostgREST query builder. The actual SQL RPC state
// machine is independently exercised by scheduled_notification_attempts.test.sql.
const fixture = (kind: "expiry" | "low_stock") => {
  const pref = {
    user_id: "fixture-user",
    push_enabled: false,
    email_enabled: true,
    email_address: "fixture@example.test",
    threshold_days: 3,
    warranty_enabled: false,
    notify_at: "08:00",
    timezone: "Asia/Tokyo",
  };
  const state = {
    localHour: 8,
    emailSuccess: false,
    emailThrows: false,
    pushEnabled: false,
    finishFalse: false,
    logReadError: false,
    logWriteError: false,
    finishError: false,
    existingLog: false,
    items: ["old"],
    deliveredBodies: [] as string[],
    failures: [] as Row[],
    lowStates: new Set<string>(),
    attempt: undefined as Attempt | undefined,
    rpcCalls: [] as string[],
  };
  const client = {
    from(table: string) {
      let selection = "";
      let action = "";
      let value: Row | Row[] = {};
      let ids: string[] = [];
      const result = () => {
        if (table === "notification_preferences")
          return { data: [{ ...pref, push_enabled: state.pushEnabled }], error: null };
        if (table === "household_members")
          return { data: { household_id: "fixture-household" }, error: null };
        if (table === "user_settings") return { data: { language: "en" }, error: null };
        if (table === "items") {
          if (selection.includes("opened_at")) return { data: [], error: null };
          return {
            data: state.items.map((id) => ({
              id,
              name: id === "old" ? "Original Item" : "New Item",
              expiry_date: "2027-01-02",
              expiry_type: null,
              units: 1,
              minimum_stock: 2,
              opened_remaining: null,
              deleted_at: null,
              item_type: kind === "expiry" ? "food" : "daily_goods",
              categories: null,
            })),
            error: null,
          };
        }
        if (table === "notification_logs") {
          if (action === "upsert") {
            if (state.logWriteError) return { data: null, error: new Error("log write") };
            state.existingLog = true;
          }
          if (state.logReadError) return { data: null, error: new Error("log read") };
          return { data: state.existingLog ? { user_id: pref.user_id } : null, error: null };
        }
        if (table === "notification_failures") {
          state.failures.push(value as Row);
          return { data: null, error: null };
        }
        if (table === "low_stock_notification_states") {
          if (action === "upsert") {
            const claimed = (value as Row[]).filter(
              (row) => !state.lowStates.has(String(row.item_id)),
            );
            for (const row of claimed) state.lowStates.add(String(row.item_id));
            return { data: claimed, error: null };
          }
          if (action === "delete") for (const id of ids) state.lowStates.delete(id);
          return { data: [...state.lowStates].map((item_id) => ({ item_id })), error: null };
        }
        throw new Error("Unexpected table " + table);
      };
      const builder = {
        select(columns: string) {
          selection = columns;
          return builder;
        },
        eq() {
          return builder;
        },
        or() {
          return builder;
        },
        is() {
          return builder;
        },
        not() {
          return builder;
        },
        gt() {
          return builder;
        },
        lte() {
          return builder;
        },
        gte() {
          return builder;
        },
        order() {
          return builder;
        },
        range() {
          return builder;
        },
        in(_column: string, values: string[]) {
          ids = values;
          return builder;
        },
        upsert(row: Row | Row[]) {
          action = "upsert";
          value = row;
          return builder;
        },
        insert(row: Row) {
          action = "insert";
          value = row;
          return builder;
        },
        delete() {
          action = "delete";
          return builder;
        },
        maybeSingle() {
          return Promise.resolve(result());
        },
        then(resolve: (data: ReturnType<typeof result>) => unknown) {
          return Promise.resolve(result()).then(resolve);
        },
      };
      return builder;
    },
    rpc(name: string, args: Row) {
      state.rpcCalls.push(name);
      const hour = Number(args.p_hour);
      const keys = args.p_item_keys as string[];
      if (name === "claim_scheduled_notification_attempt") {
        if (hour === 8 && !state.attempt) {
          state.attempt = { keys, hour, state: "in_flight" };
          return Promise.resolve({ data: keys, error: null });
        }
        if (state.attempt?.state === "failed" && hour > state.attempt.hour && hour <= 10) {
          const intersection = state.attempt.keys.filter((key) => keys.includes(key));
          if (intersection.length > 0) {
            state.attempt = { keys: intersection, hour, state: "in_flight" };
            return Promise.resolve({ data: intersection, error: null });
          }
        }
        return Promise.resolve({ data: null, error: null });
      }
      assert.equal(name, "finish_scheduled_notification_attempt");
      if (state.finishFalse) return Promise.resolve({ data: false, error: null });
      if (state.finishError)
        return Promise.resolve({ data: null, error: new Error("finish failed") });
      assert.equal(state.attempt?.state, "in_flight");
      state.attempt = { keys, hour, state: args.p_delivered ? "completed" : "failed" };
      return Promise.resolve({ data: true, error: null });
    },
  };

  const env = new Map([
    ["CRON_SECRET", "fixture-cron"],
    ["SUPABASE_URL", "https://fixture.example.test"],
    ["SUPABASE_SERVICE_ROLE_KEY", "fixture-role"],
    ["RESEND_API_KEY", "fixture-resend"],
  ]);
  const deps: NotificationHandlerDependencies = {
    env: (name) => env.get(name),
    createClient: () =>
      Promise.resolve(
        client as unknown as Awaited<ReturnType<NotificationHandlerDependencies["createClient"]>>,
      ),
    now: () => new Date(Date.UTC(2027, 0, 2, state.localHour - 9)),
    fetch: (input, init) => {
      assert.equal(String(input), "https://api.resend.com/emails");
      state.deliveredBodies.push(String(init?.body));
      if (state.emailThrows) return Promise.reject(new Error("response lost after send"));
      return Promise.resolve(new Response("", { status: state.emailSuccess ? 200 : 503 }));
    },
  };
  const invoke = async (scheduled = true) => {
    const handler = kind === "expiry" ? expiryHandler : lowStockHandler;
    const response = await handler(
      new Request(
        "https://fixture.example.test/notification" + (scheduled ? "?scheduled=true" : ""),
        { method: "POST", headers: { "X-Cron-Secret": "fixture-cron" } },
      ),
      deps,
    );
    assert.equal(response.status, 200);
  };
  return { state, invoke };
};

for (const kind of ["expiry", "low_stock"] as const) {
  Deno.test(
    `${kind} real handler: fail at configured hour, retry only original items, success ends retries`,
    async () => {
      const { state, invoke } = fixture(kind);
      await invoke();
      assert.equal(state.deliveredBodies.length, 1);
      assert.equal(state.attempt?.state, "failed");
      state.localHour = 9;
      state.items.push("new");
      state.emailSuccess = true;
      await invoke();
      assert.equal(state.deliveredBodies.length, 2);
      assert.match(state.deliveredBodies[1]!, /Original Item/);
      assert.doesNotMatch(state.deliveredBodies[1]!, /New Item/);
      assert.equal(state.attempt?.state, "completed");
      state.localHour = 10;
      await invoke();
      assert.equal(state.deliveredBodies.length, 2);
    },
  );

  Deno.test(
    `${kind} real handler: lost provider response is ambiguous, does not retry`,
    async () => {
      const { state, invoke } = fixture(kind);
      state.emailThrows = true;
      await invoke();
      assert.equal(state.deliveredBodies.length, 1);
      assert.equal(state.attempt?.state, "in_flight");
      if (kind === "low_stock") assert.equal(state.lowStates.size, 0);
      state.localHour = 9;
      state.emailThrows = false;
      state.emailSuccess = true;
      await invoke();
      assert.equal(state.deliveredBodies.length, 1);
    },
  );

  Deno.test(
    `${kind} real handler: one successful channel prevents retry despite other failure`,
    async () => {
      const { state, invoke } = fixture(kind);
      state.pushEnabled = true;
      state.emailSuccess = true;
      await invoke();
      assert.equal(state.deliveredBodies.length, 1);
      assert.equal(state.failures.length, 1);
      assert.equal(state.attempt?.state, "completed");
      state.localHour = 9;
      state.items.push("new");
      await invoke();
      assert.equal(state.deliveredBodies.length, 1);
    },
  );

  Deno.test(
    `${kind} real handler: no initial eligible item cannot enable later retry`,
    async () => {
      const { state, invoke } = fixture(kind);
      state.items = [];
      await invoke();
      assert.equal(state.rpcCalls.length, 0);
      state.localHour = 9;
      state.items.push("new");
      state.emailSuccess = true;
      await invoke();
      assert.equal(state.deliveredBodies.length, 0);
    },
  );

  Deno.test(`${kind} real handler: completion returned false remains fail-closed`, async () => {
    const { state, invoke } = fixture(kind);
    state.finishFalse = true;
    state.logWriteError = true;
    await invoke();
    assert.equal(state.attempt?.state, "in_flight");
    state.localHour = 9;
    state.emailSuccess = true;
    await invoke();
    assert.equal(state.deliveredBodies.length, 1);
  });

  Deno.test(`${kind} real handler: manual failure cannot enable scheduled retries`, async () => {
    const { state, invoke } = fixture(kind);
    await invoke(false);
    assert.equal(state.deliveredBodies.length, 1);
    assert.equal(state.rpcCalls.length, 0);
    state.localHour = 9;
    await invoke();
    assert.equal(state.deliveredBodies.length, 1);
  });

  Deno.test(
    `${kind} real handler: successful delivery with failed completion write is not repeated`,
    async () => {
      const { state, invoke } = fixture(kind);
      state.emailSuccess = true;
      state.finishError = true;
      state.logWriteError = true;
      await invoke();
      assert.equal(state.deliveredBodies.length, 1);
      assert.equal(state.attempt?.state, "in_flight");
      state.localHour = 9;
      state.items.push("new");
      await invoke();
      assert.equal(state.deliveredBodies.length, 1);
    },
  );
}

Deno.test("expiry real handler: existing log or log read error fails closed", async () => {
  for (const field of ["existingLog", "logReadError"] as const) {
    const { state, invoke } = fixture("expiry");
    state[field] = true;
    await invoke();
    assert.equal(state.deliveredBodies.length, 0);
    assert.equal(state.rpcCalls.length, 0);
  }
});
