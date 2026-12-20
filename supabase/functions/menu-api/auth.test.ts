import assert from "node:assert/strict";

import { authenticate, extractBearerToken, sha256Hex } from "./auth.ts";

Deno.test("extractBearerToken - accepts hkp_ bearer tokens only", () => {
  assert.strictEqual(
    extractBearerToken("Bearer hkp_fake-key-for-tests_09"),
    "hkp_fake-key-for-tests_09",
  );
  assert.strictEqual(
    extractBearerToken("bearer   hkp_fake-key-for-tests"),
    "hkp_fake-key-for-tests",
  );
  assert.strictEqual(extractBearerToken(null), null);
  assert.strictEqual(extractBearerToken(""), null);
  assert.strictEqual(extractBearerToken("hkp_abc"), null);
  assert.strictEqual(extractBearerToken("Bearer eyJhbGciOiJIUzI1NiJ9.x.y"), null);
  assert.strictEqual(extractBearerToken("Bearer hkp_"), null);
  assert.strictEqual(extractBearerToken("Bearer hkp_a b"), null);
  assert.strictEqual(extractBearerToken("Bearer hkp_abc+/="), null);
  assert.strictEqual(extractBearerToken(`Bearer hkp_${"a".repeat(300)}`), null);
});

Deno.test(
  "sha256Hex - matches the SQL side encode(sha256(convert_to(token,'UTF8')),'hex')",
  async () => {
    assert.strictEqual(
      await sha256Hex("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  },
);

Deno.test("authenticate - resolves by hash and never sends the plaintext token", async () => {
  const seen: string[] = [];
  const agent = { tokenId: "t", userId: "u", householdId: "h", name: "Muse" };
  const result = await authenticate("Bearer hkp_fake-key-for-tests", (hash) => {
    seen.push(hash);
    return Promise.resolve(agent);
  });
  assert.deepStrictEqual(result, agent);
  assert.deepStrictEqual(seen, [await sha256Hex("hkp_fake-key-for-tests")]);
  assert.ok(!seen.includes("hkp_fake-key-for-tests"));
});

Deno.test(
  "authenticate - returns null without calling the resolver for malformed headers",
  async () => {
    let called = false;
    const result = await authenticate("Basic abc", () => {
      called = true;
      return Promise.resolve(null);
    });
    assert.strictEqual(result, null);
    assert.strictEqual(called, false);
  },
);
