import { describe, expect, it } from "bun:test";

import { parseConsumeSpeech } from "./consumeSpeechParse";

describe("parseConsumeSpeech", () => {
  it("半角算用数字と単位を抽出する", () => {
    expect(parseConsumeSpeech("たまごを2個使った", ["個"])).toEqual({
      amount: 2,
      unit: "個",
    });
  });

  it("全角算用数字を半角に正規化し、ラテン単位のカタカナ読みも認識する", () => {
    expect(parseConsumeSpeech("牛乳を２００ミリリットル使った", ["mL", "L"])).toEqual({
      amount: 200,
      unit: "mL",
    });
  });

  it("小数の数量を抽出する", () => {
    expect(parseConsumeSpeech("0.5リットル使った", ["mL", "L"])).toEqual({
      amount: 0.5,
      unit: "L",
    });
  });

  it("算用数字が無い場合は漢数字（一〜十）にフォールバックする", () => {
    expect(parseConsumeSpeech("卵を三個使った", ["個"])).toEqual({
      amount: 3,
      unit: "個",
    });
  });

  it("「十」を含む 2 桁の漢数字を解釈する（十二 → 12、二十 → 20、二十五 → 25、十 → 10）", () => {
    expect(parseConsumeSpeech("卵を十二個使った", ["個"])).toEqual({ amount: 12, unit: "個" });
    expect(parseConsumeSpeech("牛乳を二十本", ["本"])).toEqual({ amount: 20, unit: "本" });
    expect(parseConsumeSpeech("二十五個", ["個"])).toEqual({ amount: 25, unit: "個" });
    expect(parseConsumeSpeech("十個", ["個"])).toEqual({ amount: 10, unit: "個" });
  });

  it("読み仮名が部分文字列を共有する単位同士でも長い方を優先する（g vs kg の混同防止）", () => {
    expect(parseConsumeSpeech("1キログラム使った", ["g", "kg"])).toEqual({
      amount: 1,
      unit: "kg",
    });
  });

  it("略号の大文字・小文字を区別しない", () => {
    expect(parseConsumeSpeech("牛乳を200ml使った", ["mL", "L"])).toEqual({
      amount: 200,
      unit: "mL",
    });
    expect(parseConsumeSpeech("200 ML使った", ["mL", "L"])).toEqual({ amount: 200, unit: "mL" });
    expect(parseConsumeSpeech("1.5Lつかった", ["mL", "L"])).toEqual({ amount: 1.5, unit: "L" });
  });

  it("英語の単位を認識し、単語の一部の g や l には一致しない", () => {
    expect(parseConsumeSpeech("used 1 kilogram", ["g", "kg"])).toEqual({ amount: 1, unit: "kg" });
    expect(parseConsumeSpeech("used 200 milliliters", ["mL", "L"])).toEqual({
      amount: 200,
      unit: "mL",
    });
    expect(parseConsumeSpeech("used 3 eggs", ["g", "kg"])).toEqual({ amount: 3, unit: null });
  });

  it("桁区切りのカンマを数値の一部として読む", () => {
    expect(parseConsumeSpeech("1,000ミリリットル使った", ["mL", "L"])).toEqual({
      amount: 1000,
      unit: "mL",
    });
    expect(parseConsumeSpeech("12,500グラム", ["g"])).toEqual({ amount: 12500, unit: "g" });
  });

  it("百・千の漢数字を解釈する", () => {
    expect(parseConsumeSpeech("二百グラム", ["g"])).toEqual({ amount: 200, unit: "g" });
    expect(parseConsumeSpeech("千五百ミリ", ["mL"])).toEqual({ amount: 1500, unit: "mL" });
    expect(parseConsumeSpeech("三百二十五グラム", ["g"])).toEqual({ amount: 325, unit: "g" });
  });

  it("数量・単位のどちらも見つからない場合はnullを返す", () => {
    expect(parseConsumeSpeech("よくわからない発話", ["個", "mL"])).toEqual({
      amount: null,
      unit: null,
    });
  });

  it("候補単位が空でも数量だけは抽出できる", () => {
    expect(parseConsumeSpeech("2個使った", [])).toEqual({
      amount: 2,
      unit: null,
    });
  });
});
