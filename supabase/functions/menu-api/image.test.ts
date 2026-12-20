import assert from "node:assert/strict";

import { decodeBase64Image, detectImageType, MAX_IMAGE_BYTES, readImageInput } from "./image.ts";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0];
const JPEG = [0xff, 0xd8, 0xff, 0xdb, 0];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0];

Deno.test("detectImageType - recognises jpeg / png / webp by magic bytes only", () => {
  assert.deepStrictEqual(detectImageType(new Uint8Array(JPEG)), {
    contentType: "image/jpeg",
    extension: "jpg",
  });
  assert.strictEqual(detectImageType(new Uint8Array(PNG))?.extension, "png");
  assert.strictEqual(detectImageType(new Uint8Array(WEBP))?.extension, "webp");
  // RIFF でも WAVE は画像ではない
  assert.strictEqual(
    detectImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])),
    null,
  );
  assert.strictEqual(detectImageType(new TextEncoder().encode("GIF89a")), null);
  assert.strictEqual(detectImageType(new Uint8Array([0xff, 0xd8])), null);
});

Deno.test("decodeBase64Image - standard, url-safe, data URL and whitespace", () => {
  const bytes = new Uint8Array([0xfb, 0xff, 0x00, 0x10]);
  const standard = btoa(String.fromCharCode(...bytes)); // "+/8AEA=="
  assert.deepStrictEqual(decodeBase64Image(standard), bytes);
  assert.deepStrictEqual(
    decodeBase64Image(standard.replace(/=+$/, "").replace("+", "-").replace("/", "_")),
    bytes,
  );
  assert.deepStrictEqual(decodeBase64Image(`data:image/png;base64,${standard}`), bytes);
  assert.deepStrictEqual(
    decodeBase64Image(`  ${standard.slice(0, 3)}\n${standard.slice(3)}  `),
    bytes,
  );
  assert.strictEqual(decodeBase64Image(""), null);
  assert.strictEqual(decodeBase64Image("not base64!"), null);
  assert.strictEqual(decodeBase64Image("data:image/png;base64,"), null);
});

const req = (body: BodyInit, contentType?: string, headers: Record<string, string> = {}) =>
  new Request("https://example.test/", {
    method: "PUT",
    body,
    headers: contentType ? { "Content-Type": contentType, ...headers } : headers,
  });

Deno.test("readImageInput - raw body and octet-stream", async () => {
  const raw = await readImageInput(req(new Uint8Array(PNG), "image/png"));
  assert.ok(raw.ok && raw.image.contentType === "image/png");
  const octet = await readImageInput(req(new Uint8Array(WEBP), "application/octet-stream"));
  assert.ok(octet.ok && octet.image.extension === "webp");
});

Deno.test("readImageInput - error statuses", async () => {
  const empty = await readImageInput(req(new Uint8Array(), "image/png"));
  assert.ok(!empty.ok && empty.status === 400);

  const declaredTooLarge = await readImageInput(
    req(new Uint8Array(PNG), "image/png", { "Content-Length": String(MAX_IMAGE_BYTES + 1) }),
  );
  assert.ok(!declaredTooLarge.ok && declaredTooLarge.status === 413);

  const noType = await readImageInput(req(new Uint8Array(PNG)));
  assert.ok(!noType.ok && noType.status === 415);

  const notJson = await readImageInput(req("{", "application/json"));
  assert.ok(!notJson.ok && notJson.status === 400);

  const arrayBody = await readImageInput(req("[]", "application/json"));
  assert.ok(!arrayBody.ok && arrayBody.status === 400);

  const tooLargeBase64 = await readImageInput(
    req(
      JSON.stringify({
        data: btoa(String.fromCharCode(...JPEG)) + "A".repeat(MAX_IMAGE_BYTES * 1.5),
      }),
      "application/json",
    ),
  );
  assert.ok(!tooLargeBase64.ok && tooLargeBase64.status === 413);
});

Deno.test(
  "readImageInput - accepts MIME line-wrapped base64 of an image just under 5MB",
  async () => {
    const bytes = new Uint8Array(MAX_IMAGE_BYTES - 1024);
    bytes.set(PNG);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const wrapped = (btoa(binary).match(/.{1,76}/g) ?? []).join("\r\n");
    const result = await readImageInput(
      req(JSON.stringify({ data: `data:image/png;base64,${wrapped}` }), "application/json"),
    );
    assert.ok(result.ok, JSON.stringify(!result.ok && result));
    assert.strictEqual(result.bytes.byteLength, bytes.byteLength);
  },
);
