import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

import { mergeReports, mutationScore, planShards, selectFiles } from "./mutation-shards";

const report = (files: Record<string, string[]>) => ({
  files: Object.fromEntries(
    Object.entries(files).map(([path, statuses]) => [
      path,
      { mutants: statuses.map((status) => ({ status })) },
    ]),
  ),
});

describe("planShards", () => {
  const files = [
    { path: "a.ts", size: 10 },
    { path: "b.ts", size: 60 },
    { path: "c.ts", size: 30 },
    { path: "d.ts", size: 30 },
  ];

  it("すべてのファイルを 1 度ずつ、大きさが偏らないように分ける", () => {
    expect(planShards(files, 2)).toEqual([
      ["a.ts", "b.ts"],
      ["c.ts", "d.ts"],
    ]);
  });

  it("入力の順番が違っても同じ分担になる", () => {
    expect(planShards([...files].reverse(), 2)).toEqual(planShards(files, 2));
  });
});

describe("selectFiles", () => {
  it("`!` で始まるパターンを除外する", () => {
    expect(
      selectFiles(
        ["src/lib/a.ts", "src/lib/deep/b.ts", "src/lib/a.test.ts", "src/routes/c.tsx"],
        ["src/lib/**/*.ts", "!src/**/*.test.ts"],
      ),
    ).toEqual(["src/lib/a.ts", "src/lib/deep/b.ts"]);
  });
});

describe("mergeReports", () => {
  it("全分担のファイルを 1 つにまとめる", () => {
    const merged = mergeReports([report({ "a.ts": ["Killed"] }), report({ "b.ts": ["Survived"] })]);
    expect(Object.keys(merged.files)).toEqual(["a.ts", "b.ts"]);
    expect(mutationScore(merged)).toBe(50);
  });

  it("同じファイルが重なっていれば失敗する", () => {
    expect(() => mergeReports([report({ "a.ts": [] }), report({ "a.ts": [] })])).toThrow("a.ts");
  });
});

describe("mutationScore", () => {
  it("Timeout は検知、NoCoverage は未検知とし、無効な mutant は数えない", () => {
    expect(
      mutationScore(
        report({
          "a.ts": ["Killed", "Timeout", "Survived", "NoCoverage", "Ignored", "CompileError"],
        }),
      ),
    ).toBe(50);
  });

  it("有効な mutant がなければ null", () => {
    expect(mutationScore(report({ "a.ts": ["Ignored"] }))).toBeNull();
  });
});

describe("stryker.config.json", () => {
  it("src が読む最上位ディレクトリをサンドボックスから除外しない (#1521)", () => {
    const { ignorePatterns } = JSON.parse(readFileSync("stryker.config.json", "utf8")) as {
      ignorePatterns: string[];
    };
    const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((path) => /\.tsx?$/.test(path))
      .map((path) => readFileSync(`src/${path}`, "utf8"));
    const excludedButUsed = ignorePatterns.filter((dir) =>
      sources.some((source) => source.includes(`../${dir}/`)),
    );
    expect(excludedButUsed).toEqual([]);
  });
});
