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

  it("トップレベルの破壊的 SQL を検出し、安全な DDL は通す", () => {
    const flagged = {
      "drop.sql": "drop policy if exists p on t;",
      "truncate.sql": "TRUNCATE t;",
      "delete.sql": "delete from t where id = 1;",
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

  const fn = (body: string, returns = "void") =>
    `create or replace function f() returns ${returns} language plpgsql as $$\nbegin\n  ${body};\nend;\n$$;\n`;
  const deleting = fn("delete from t");
  const expectFlagged = (cases: Record<string, string>, expected: string[]) => {
    const files = Object.keys(cases).map((name) => `${name}.sql`);
    for (const [name, sql] of Object.entries(cases)) write(dir, `${name}.sql`, sql);
    expect(find(...files)).toEqual({ exitCode: 0, lines: expected.map((name) => `${name}.sql`) });
  };
  const allFlagged = (cases: Record<string, string>) => expectFlagged(cases, Object.keys(cases));

  it("関数を実行しえない文だけのファイルでは、関数本体を検査から外す (#1441)", () => {
    expectFlagged(
      {
        "fn-grant": `-- 「削除」用\n${deleting}revoke all on function f() from public;\ngrant execute on function f() to authenticated;`,
        "fn-tag":
          "CREATE FUNCTION public.f() RETURNS void AS $body$ truncate t; $body$ LANGUAGE sql;",
        "fn-nested-tag":
          "create function f() returns void language sql as $a$ select $$x$$; delete from t; $a$;",
        proc: "create procedure p() language sql as $$ delete from t $$;",
        "fn-table": `begin;\ncreate table if not exists public.a (id uuid default gen_random_uuid(), "b" text);\ncreate index if not exists i on public.a (id, "b" desc);\nalter table public.a enable row level security;\ncreate policy "p" on public.a using (auth.uid() = id);\n${fn("delete from t", "trigger")}create trigger tr after insert on public.a for each row execute function f();\ncomment on table public.a is '控え';\ncommit;`,
      },
      [],
    );
  });

  it("関数定義の外にある破壊的 SQL を検出する", () => {
    const safeFn = "create function f() returns void language sql as $$ select 1 $$;";
    allFlagged({
      "do-block": "do $$ begin delete from t; end $$;",
      "before-fn": `drop table u; ${safeFn}`,
      "after-fn-same-line": `${safeFn} truncate u;`,
      "missing-semicolon": "create function f() returns void as $$ select 1 $$\ndelete from t;",
      "tag-case":
        "create function f() returns void as $a$ select 1 $A$; $a$ language sql; delete from t; comment on table t is $A$ $A$;",
      "comment-dollar": `-- $$\n${safeFn}\ndelete from t;`,
      "string-dollar": `comment on table t is '$$'; ${safeFn} delete from t; comment on table t is '$$';`,
      "carriage-return": `${safeFn} -- as $$\rdelete from t;\n-- $$`,
      "atomic-case-label":
        "create function f() returns int begin atomic select 1 as case; end; begin; delete from t; end;",
    });
  });

  it("適用時に関数が実行されうる文があれば、本体も検査する", () => {
    allFlagged({
      select: `${deleting}select f();`,
      call: "create procedure p() language sql as $$ truncate t; $$;\ncall p();",
      "do-perform": `${deleting}do $x$ begin perform f(); end $x$;`,
      "do-dynamic": `${deleting}do $x$ begin execute format('select %I()', 'f'); end $x$;`,
      "existing-trigger": `${fn("delete from t", "trigger")}update items set name = name;`,
      "via-earlier-function": `${deleting}select defined_in_earlier_migration();`,
      "attribute-notation":
        "create function f(t) returns int language sql as $$ delete from u returning 1 $$;\nselect t.f from t;",
      "column-default": `${deleting}alter table t add column c int default f();`,
      "create-table-as": `${deleting}create table y as select f();`,
      "expression-index": `${deleting}create index i on t (f(id));`,
      "partial-index": `${deleting}create index i on t (id) where f();`,
      "validate-constraint": `${deleting}alter table t validate constraint uses_f;`,
    });
  });

  it("解析できない SQL や対象外の書き方では、ファイル全体を検査する", () => {
    allFlagged({
      "unclosed-dollar": "create function f() returns void as $a$ delete from t; $b$;",
      "unclosed-quote": `comment on table t is 'x; ${deleting}`,
      "unclosed-comment": `/* ${deleting}`,
      "nested-comment": `/* /* */ */ ${deleting}`,
      "backslash-string": `comment on table t is E'\\''; ${deleting}`,
      "non-ascii-identifier": `create table é (id int); ${deleting}`,
      "quoted-body": "create function f() returns void as ' delete from t;' language sql;",
      "atomic-body": "create function f() returns void begin atomic delete from t; end;",
      "dollar-comment-text": "comment on table t is $$ delete from t $$;",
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
