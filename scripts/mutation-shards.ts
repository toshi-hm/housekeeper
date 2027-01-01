#!/usr/bin/env bun
// #1521: Mutation Testing を分割して並列に実行するための補助スクリプト。
//   bun run scripts/mutation-shards.ts config <番号 1..n> <n>  … 分担分の Stryker 設定を書き出す
//   bun run scripts/mutation-shards.ts merge <n> <dir>         … dir/mutation-<番号>.json を 1 つにまとめる
//   bun run scripts/mutation-shards.ts gate                    … まとめた結果を thresholds.break で判定する
import { existsSync, globSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, matchesGlob } from "node:path";

const CONFIG_PATH = "stryker.config.json";
const SHARD_CONFIG_PATH = "reports/stryker-shard.config.json";
const REPORT_PATH = "reports/mutation/mutation.json";

interface SourceFile {
  path: string;
  size: number;
}

interface MutationReport {
  files: Record<string, { mutants: { status: string }[] }>;
  [key: string]: unknown;
}

interface StrykerConfig {
  mutate: string[];
  thresholds: { high: number; low: number; break: number | null };
  [key: string]: unknown;
}

/** 大きいファイルから順に、合計が最も小さい分担へ割り当てる。同じ入力なら結果は常に同じ。 */
export const planShards = (files: SourceFile[], total: number): string[][] => {
  const shards = Array.from({ length: total }, () => ({ size: 0, paths: [] as string[] }));
  const ordered = [...files].sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1));
  for (const file of ordered) {
    const lightest = shards.reduce((min, shard) => (shard.size < min.size ? shard : min));
    lightest.size += file.size;
    lightest.paths.push(file.path);
  }
  return shards.map((shard) => shard.paths.sort());
};

/** `mutate` のパターン（`!` は除外）に合うファイルを返す。 */
export const selectFiles = (paths: string[], patterns: string[]): string[] => {
  const include = patterns.filter((p) => !p.startsWith("!"));
  const exclude = patterns.filter((p) => p.startsWith("!")).map((p) => p.slice(1));
  return paths.filter(
    (path) =>
      include.some((p) => matchesGlob(path, p)) && !exclude.some((p) => matchesGlob(path, p)),
  );
};

export const mergeReports = (reports: MutationReport[]): MutationReport => {
  const [first] = reports;
  if (!first) throw new Error("まとめる結果がありません");
  const files: MutationReport["files"] = {};
  for (const report of reports) {
    for (const [path, file] of Object.entries(report.files)) {
      if (path in files) throw new Error(`複数の分担に同じファイルがあります: ${path}`);
      files[path] = file;
    }
  }
  return { ...first, files };
};

/** Stryker と同じく、Killed と Timeout を検知、Survived と NoCoverage を未検知として数える。 */
export const mutationScore = (report: MutationReport): number | null => {
  const statuses = Object.values(report.files).flatMap((file) => file.mutants.map((m) => m.status));
  const detected = statuses.filter((s) => s === "Killed" || s === "Timeout").length;
  const undetected = statuses.filter((s) => s === "Survived" || s === "NoCoverage").length;
  const valid = detected + undetected;
  return valid === 0 ? null : (detected / valid) * 100;
};

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

const writeJson = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
};

const parseCount = (value: string | undefined): number => {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) throw new Error(`分割数や番号が不正です: ${value}`);
  return count;
};

const writeShardConfig = (index: number, total: number): void => {
  if (index > total) throw new Error(`番号 ${index} が分割数 ${total} を超えています`);
  const config = readJson<StrykerConfig>(CONFIG_PATH);
  const paths = selectFiles(globSync("src/**/*.{ts,tsx}"), config.mutate);
  const files = paths.map((path) => ({ path, size: statSync(path).size }));
  const mutate = planShards(files, total)[index - 1] ?? [];
  if (mutate.length === 0) throw new Error("この分担に割り当てるファイルがありません");
  // 閾値は全体のスコアで判定するため、分担ごとの判定は切る。
  writeJson(SHARD_CONFIG_PATH, {
    ...config,
    mutate,
    thresholds: { ...config.thresholds, break: null },
  });
  console.log(`${SHARD_CONFIG_PATH}: ${mutate.length} / ${files.length} ファイル`);
};

const mergeShardReports = (total: number, dir: string): void => {
  const paths = Array.from({ length: total }, (_, i) => join(dir, `mutation-${i + 1}.json`));
  const missing = paths.filter((path) => !existsSync(path));
  // 一部だけのスコアを全体の結果として見せない。
  if (missing.length > 0) throw new Error(`結果がない分担があります: ${missing.join(", ")}`);
  writeJson(REPORT_PATH, mergeReports(paths.map((path) => readJson<MutationReport>(path))));
};

const checkThreshold = (): void => {
  const minimum = readJson<StrykerConfig>(CONFIG_PATH).thresholds.break;
  const score = mutationScore(readJson<MutationReport>(REPORT_PATH));
  if (score === null) throw new Error("有効な mutant がありません");
  console.log(`Mutation score: ${score.toFixed(2)}% (break: ${minimum ?? "なし"})`);
  if (minimum !== null && score < minimum) process.exit(1);
};

const main = (): void => {
  const [command, ...args] = process.argv.slice(2);
  if (command === "config") writeShardConfig(parseCount(args[0]), parseCount(args[1]));
  else if (command === "merge" && args[1]) mergeShardReports(parseCount(args[0]), args[1]);
  else if (command === "gate") checkThreshold();
  else throw new Error("使い方: mutation-shards.ts config <番号> <n> | merge <n> <dir> | gate");
};

if (import.meta.main) main();
