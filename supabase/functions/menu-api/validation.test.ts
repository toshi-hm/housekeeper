import assert from "node:assert/strict";

import { menuImportPayloadCases, normalizeErrorPaths } from "./fixtures/import-payloads.ts";
import { parseMenuImportPayload } from "./validation.ts";

// アプリ側（src/types/menu.parity.test.ts）と同じケースを使い、スキーマのずれを検出する（#1372）
for (const { name, payload, errorPaths } of menuImportPayloadCases) {
  Deno.test(`menu-api validation parity - ${name}`, () => {
    const result = parseMenuImportPayload(payload);
    const actual = result.ok ? [] : normalizeErrorPaths(result.issues.map((issue) => issue.path));
    assert.deepEqual(actual, normalizeErrorPaths(errorPaths));
  });
}
