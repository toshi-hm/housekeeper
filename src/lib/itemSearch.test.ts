import { describe, expect, test } from "bun:test";

import { matchesItemSearch } from "@/lib/itemSearch";

const matches = (name: string, search: string) => matchesItemSearch({ name }, search);

describe("matchesItemSearch", () => {
  test("ひらがな・カタカナ・半角カナ・全角英数・大文字小文字を区別しない", () => {
    expect(matches("バーモントカレー", "かれー")).toBe(true);
    expect(matches("とうふ", "トウフ")).toBe(true);
    expect(matches("ヨーグルト", "ﾖｰｸﾞﾙﾄ")).toBe(true);
    expect(matches("ＣｏｏｋＤｏ", "cookdo")).toBe(true);
    expect(matches("バーモントカレー", "しちゅー")).toBe(false);
  });

  test("漢字の名前が読みで見つかる", () => {
    expect(matches("北海道牛乳", "ぎゅうにゅう")).toBe(true);
    expect(matches("玉ねぎ", "タマネギ")).toBe(true);
    expect(matches("豚こま肉", "ぶたこま")).toBe(true);
    expect(matches("牛豚合挽肉", "ひきにく")).toBe(true);
    expect(matches("玄米茶", "げんまいちゃ")).toBe(true);
    expect(matches("玄米", "こめ")).toBe(true);
    expect(matches("ゴミ袋", "ごみぶくろ")).toBe(true);
  });

  test("かなの名前が漢字で見つかる", () => {
    expect(matches("もめんとうふ", "豆腐")).toBe(true);
    expect(matches("たまご 10個", "卵")).toBe(true);
  });

  test("1 字の漢字は、短い読みだけで無関係な名前に一致しない", () => {
    expect(matches("すき焼のたれ", "酢")).toBe(false);
    expect(matches("にんにく", "肉")).toBe(false);
    expect(matches("沖縄もずく三杯酢", "酢")).toBe(true);
  });

  test("空白で区切ると、すべての語を含むものだけに一致する", () => {
    expect(matches("ブルドックソース 中濃ソース", "中濃　ぶるどっく")).toBe(true);
    expect(matches("ブルドックソース 中濃ソース", "中濃 キッコーマン")).toBe(false);
    expect(matches("牛乳", " ")).toBe(true);
  });

  test("バーコードでも見つかり、記号は文字のまま扱う", () => {
    expect(matchesItemSearch({ name: "牛乳", barcode: "4901234567890" }, "４９０１２")).toBe(true);
    expect(matchesItemSearch({ name: "牛乳", barcode: null }, "4901")).toBe(false);
    expect(matches("65%カロリーカット", "65%")).toBe(true);
    expect(matches("牛乳", "%")).toBe(false);
  });
});
