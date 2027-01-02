import { afterEach, describe, expect, test } from "bun:test";

import i18n from "@/lib/i18n";

describe("ページの言語", () => {
  const original = i18n.language;
  afterEach(async () => {
    await i18n.changeLanguage(original);
  });

  test("表示中の言語に合わせて html の lang を変える", async () => {
    await i18n.changeLanguage("en");
    expect(document.documentElement.lang).toBe("en");
    await i18n.changeLanguage("ja");
    expect(document.documentElement.lang).toBe("ja");
  });
});
