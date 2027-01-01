import assert from "node:assert/strict";

import { postRequest, withStubbedSupabase } from "../_shared/handler-test-utils.ts";
import { buildMatchedItems, handler } from "./index.ts";

Deno.test("inventory-chat handler - responds to preflight", async () => {
  const response = await handler(new Request("https://example.test", { method: "OPTIONS" }));
  assert.strictEqual(response.status, 200);
});

Deno.test("inventory-chat handler - rejects unsupported methods", async () => {
  const response = await handler(new Request("https://example.test", { method: "GET" }));
  assert.strictEqual(response.status, 405);
});

Deno.test("inventory-chat handler - rejects requests without an Authorization header", async () => {
  await withStubbedSupabase({}, async () => {
    const response = await handler(postRequest(JSON.stringify({ message: "hi" }), false));
    assert.strictEqual(response.status, 401);
  });
});

for (const [label, raw] of [
  ["malformed JSON", "{not json"],
  ["null", "null"],
  ["an array", "[]"],
] as const) {
  Deno.test(
    `inventory-chat handler - rejects a body that is ${label} without consuming the rate limit`,
    async () => {
      await withStubbedSupabase({}, async (calls) => {
        const response = await handler(postRequest(raw));
        assert.strictEqual(response.status, 400);
        assert.strictEqual(
          ((await response.json()) as { error: string }).error,
          "Invalid JSON body",
        );
        assert.ok(!calls.some((path) => path.includes("rate_limit")));
      });
    },
  );
}

Deno.test("inventory-chat handler - rejects an empty or non-string message", async () => {
  await withStubbedSupabase({}, async () => {
    for (const message of ["", "   ", 123, undefined]) {
      const response = await handler(postRequest(JSON.stringify({ message })));
      assert.strictEqual(response.status, 400);
      assert.strictEqual(
        ((await response.json()) as { error: string }).error,
        "message is required",
      );
    }
  });
});

Deno.test("inventory-chat handler - rejects an over-long message", async () => {
  await withStubbedSupabase({}, async () => {
    const response = await handler(postRequest(JSON.stringify({ message: "a".repeat(501) })));
    assert.strictEqual(response.status, 400);
    assert.strictEqual(((await response.json()) as { error: string }).error, "message is too long");
  });
});

Deno.test(
  "inventory-chat handler - returns 429 with Retry-After when the rate limit is exceeded",
  async () => {
    await withStubbedSupabase(
      { rateLimit: { allowed: false, retry_after_seconds: 42 } },
      async () => {
        const response = await handler(postRequest(JSON.stringify({ message: "牛乳は？" })));
        assert.strictEqual(response.status, 429);
        assert.strictEqual(response.headers.get("Retry-After"), "42");
        assert.strictEqual(((await response.json()) as { error: string }).error, "rate_limited");
      },
    );
  },
);

Deno.test("buildMatchedItems - 残量は AI の返答ではなく登録値を返す (#1601)", () => {
  const milk = {
    id: "i1",
    name: "牛乳",
    units: 2,
    content_amount: 500,
    content_unit: "mL",
    opened_remaining: 200,
    expiry_date: "2027-01-10",
    storage_locations: { name: "冷蔵庫" },
  } as unknown as Parameters<typeof buildMatchedItems>[1][number];
  assert.deepStrictEqual(
    buildMatchedItems([{ id: "i1", name: "ぎゅうにゅう", total_remaining: "7000mL" }], [milk]),
    [
      {
        id: "i1",
        name: "牛乳",
        total_remaining: "700mL",
        expiry_date: "2027-01-10",
        storage_location: "冷蔵庫",
      },
    ],
  );
});
