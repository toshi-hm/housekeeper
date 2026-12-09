import assert from "node:assert/strict";
import { handler } from "./index.ts";
import type { OrphanMenuImageStore } from "./cleanup.ts";

const SECRET = "test-cron-secret";

const request = (headers: Record<string, string> = {}, method = "POST") =>
  new Request("https://example.com/functions/v1/cleanup-menu-images", { method, headers });

const fakeStore = (paths: string[]) => {
  const removed: string[] = [];
  let listed = false;
  const store: OrphanMenuImageStore = {
    listOrphans() {
      if (listed) return Promise.resolve([]);
      listed = true;
      return Promise.resolve(paths);
    },
    remove(p) {
      removed.push(...p);
      return Promise.resolve(p);
    },
  };
  return { store, removed };
};

Deno.test("handler - rejects requests without the cron secret", async () => {
  Deno.env.set("CRON_SECRET", SECRET);
  const { store, removed } = fakeStore(["hh/r1/a.webp"]);
  const res = await handler(request({ "X-Cron-Secret": "wrong" }), () => Promise.resolve(store));
  assert.strictEqual(res.status, 401);
  assert.deepStrictEqual(removed, []);
});

Deno.test("handler - rejects non-POST", async () => {
  Deno.env.set("CRON_SECRET", SECRET);
  const res = await handler(request({ "X-Cron-Secret": SECRET }, "GET"));
  assert.strictEqual(res.status, 405);
});

Deno.test("handler - removes orphans and returns the count", async () => {
  Deno.env.set("CRON_SECRET", SECRET);
  const { store, removed } = fakeStore(["hh/r1/a.webp", "hh/r2/b.jpg"]);
  const res = await handler(request({ "X-Cron-Secret": SECRET }), () => Promise.resolve(store));
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { removed: 2, batches: 1, truncated: false });
  assert.deepStrictEqual(removed, ["hh/r1/a.webp", "hh/r2/b.jpg"]);
});

Deno.test("handler - returns 500 when the store fails", async () => {
  Deno.env.set("CRON_SECRET", SECRET);
  const failing: OrphanMenuImageStore = {
    listOrphans: () => Promise.reject(new Error("rpc failed")),
    remove: () => Promise.resolve([]),
  };
  const res = await handler(request({ "X-Cron-Secret": SECRET }), () => Promise.resolve(failing));
  assert.strictEqual(res.status, 500);
});
