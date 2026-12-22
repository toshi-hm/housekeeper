import { readFileSync } from "node:fs";

import { describe, expect, it } from "bun:test";

import { MENU_IMPORT_LIMITS } from "../../supabase/functions/_shared/menu-import-schema";

const spec = readFileSync(
  new URL("../../docs/specs/features/agent-menu.md", import.meta.url),
  "utf8",
);
const section = spec.split("### 3.1 ")[1]?.split("### 3.2 ")[0] ?? "";

// Read the documented values so edits to either the contract or the spec fail this check.
const documentedLimit = (pattern: RegExp): number => Number(section.match(pattern)?.[1]);

describe("MENU_IMPORT_LIMITS", () => {
  it("matches every limit documented in agent-menu.md §3.1", () => {
    expect(MENU_IMPORT_LIMITS).toEqual({
      maxDays: documentedLimit(/`days` は 1〜(\d+) 件/),
      recipeName: documentedLimit(/"name":.*\/\/ 必須, 1-(\d+) 文字/),
      description: documentedLimit(/"description":.*\/\/ 任意, ≤ (\d+)/),
      ingredients: documentedLimit(/\/\/ 任意, ≤ (\d+) 件\s*\{/),
      ingredientName: documentedLimit(/"name":.*\/\/ 必須, 1-(\d+)\s*$/m),
      unit: documentedLimit(/"unit":.*\/\/ 任意, ≤ (\d+)/),
      steps: documentedLimit(/"steps":.*\/\/ 任意, ≤ (\d+) 件/),
      step: documentedLimit(/"steps":.*各 ≤ (\d+)/),
      source: documentedLimit(/"source":.*\/\/ 任意, ≤ (\d+)/),
    });
  });
});
