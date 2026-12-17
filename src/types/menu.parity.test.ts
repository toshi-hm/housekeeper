import { describe, expect, it } from "bun:test";

import {
  menuImportPayloadCases,
  normalizeErrorPaths,
} from "../../supabase/functions/menu-api/fixtures/import-payloads";
import { parseMenuImportJson } from "./menu";

// menu-api（supabase/functions/menu-api/validation.test.ts）と同じケースを使い、
// アプリと API でスキーマがずれていないことを確かめる（#1372）
describe("menuImportPayloadSchema と menu-api の一致", () => {
  it.each(menuImportPayloadCases.map((testCase) => [testCase.name, testCase] as const))(
    "%s",
    (_name, { payload, errorPaths }) => {
      const result = parseMenuImportJson(JSON.stringify(payload));
      const actual = result.success
        ? []
        : normalizeErrorPaths(result.issues.map((issue) => issue.path));
      expect(actual).toEqual(normalizeErrorPaths(errorPaths));
    },
  );
});
