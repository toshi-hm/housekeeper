import { afterAll, describe, expect, it } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "deploy-scripts-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = (cmd: string[], cwd: string, env: Record<string, string> = {}) => {
  const { exitCode, stdout } = Bun.spawnSync(cmd, { cwd, env: { ...process.env, ...env } });
  return { exitCode, lines: stdout.toString().split("\n").filter(Boolean) };
};
const script = (name: string) => resolve(import.meta.dir, name);
const write = (dir: string, path: string, content: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};

describe("edge-function-targets.sh", () => {
  const repo = join(root, "repo");
  mkdirSync(repo);
  const git = (...args: string[]) => {
    const result = run(
      ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      repo,
    );
    if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed`);
    return result.lines[0] ?? "";
  };
  const commit = (path: string, content = path) => {
    write(repo, path, content);
    git("add", "-A");
    git("commit", "-qm", path);
    return git("rev-parse", "HEAD");
  };
  const targets = (base: string, target: string) =>
    run(["bash", script("edge-function-targets.sh"), base, target], repo);

  git("init", "-q");
  write(repo, "supabase/functions/_shared/x.ts", "x");
  write(repo, "supabase/functions/b/index.ts", "b");
  const first = commit("supabase/functions/a/index.ts");
  const changedA = commit("supabase/functions/a/index.ts", "a2");
  const docsOnly = commit("docs/readme.md");

  it("直前のコミットが無関係でも、最後のデプロイ以降に変わった Function を拾う (#1440)", () => {
    expect(targets(first, docsOnly)).toEqual({ exitCode: 0, lines: ["a"] });
    expect(targets(changedA, docsOnly)).toEqual({ exitCode: 0, lines: [] });
  });

  it("デプロイ記録が無ければ全 Function を対象にする", () => {
    expect(targets("", docsOnly)).toEqual({ exitCode: 0, lines: ["a", "b"] });
  });

  it("git diff の失敗を「変更なし」と扱わない", () => {
    expect(targets("0".repeat(40), docsOnly).exitCode).not.toBe(0);
  });

  it("デプロイ済みより古いコミットは対象にしない", () => {
    expect(targets(docsOnly, first)).toEqual({ exitCode: 0, lines: [] });
  });

  it("共有コード・設定の変更は全 Function、削除した Function は対象外", () => {
    const shared = commit("supabase/functions/_shared/x.ts", "x2");
    expect(targets(docsOnly, shared).lines).toEqual(["a", "b"]);
    const config = commit("supabase/config.toml");
    expect(targets(shared, config).lines).toEqual(["a", "b"]);
    git("rm", "-rq", "supabase/functions/b");
    git("commit", "-qm", "remove b");
    expect(targets(config, git("rev-parse", "HEAD"))).toEqual({ exitCode: 0, lines: [] });
  });
});

describe("find-destructive-migrations.sh", () => {
  const dir = join(root, "sql");
  const find = (...files: string[]) =>
    run(["bash", script("find-destructive-migrations.sh"), ...files], dir);

  it("既存の判定基準で検出する（関数本体の delete from も含む）", () => {
    const flagged = {
      "drop.sql": "drop policy if exists p on t;",
      "truncate.sql": "TRUNCATE t;",
      "body.sql": "create function f() returns void as $$\n  delete from t;\n$$ language sql;",
      "rename.sql": "alter table t rename to u;",
      "type.sql": "alter table t alter column c set data type text;",
    };
    const safe = {
      "add.sql": "alter table t add column c text;",
      "index.sql": "create index i on t (dropped_at);",
    };
    for (const [name, sql] of Object.entries({ ...flagged, ...safe })) write(dir, name, sql);
    expect(find(...Object.keys(flagged), ...Object.keys(safe))).toEqual({
      exitCode: 0,
      lines: Object.keys(flagged),
    });
  });

  it("ファイルが無ければ失敗する", () => {
    expect(find("missing.sql").exitCode).toBe(1);
  });
});

describe("list-pending-migrations.sh", () => {
  const bin = join(root, "bin");
  write(bin, "bunx", '#!/bin/sh\nprintf "%b\\n" "$FAKE_OUTPUT"\nexit "$FAKE_EXIT"\n');
  chmodSync(join(bin, "bunx"), 0o755);
  const pending = (output: string, exit = "0") =>
    run(["bash", script("list-pending-migrations.sh")], root, {
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_OUTPUT: output,
      FAKE_EXIT: exit,
    });

  it("未適用のファイル名だけを返す", () => {
    expect(
      pending("Skipping migration README.md...\nWould push:\n • 20261222000000_frozen_lots.sql"),
    ).toEqual({ exitCode: 0, lines: ["20261222000000_frozen_lots.sql"] });
    expect(pending("Remote database is up to date.")).toEqual({ exitCode: 0, lines: [] });
  });

  it("CLI の失敗や未知の出力を「未適用なし」と扱わない", () => {
    expect(pending("connection failed", "1").exitCode).toBe(1);
    expect(pending("something new").exitCode).toBe(1);
  });
});
