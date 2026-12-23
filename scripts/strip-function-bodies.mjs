// 適用時に実行されない関数本体を除いた SQL を標準出力へ出す（find-destructive-migrations.sh 用、#1441）。
//
// 関数の呼び出しは名前では見つけきれない（既存のトリガー、動的 SQL、別の関数経由など）。
// そのため、ファイル全体が「関数を実行しえない文」だけでできている場合に限って本体を除く。
// 一覧に無い文や解釈できない文字が1つでもあれば、原文のまま返して全体を検査させる。
import { readFileSync } from "node:fs";

// 閉じていない引用符・コメント、入れ子のコメント、バックスラッシュを含む文字列、
// 引用符の外の非 ASCII 文字は、どれにも一致させず「解釈できない」とする。
const TOKEN =
  /(?<space>[ \t\r\n\f\v]+|--[^\r\n]*|\/\*(?:(?!\/\*|\*\/)[^])*\*\/)|(?<string>'(?:[^'\\]|'')*'(?!'))|(?<quoted>"(?:[^"]|"")+"(?!"))|(?<body>(?<tag>\$(?:[A-Za-z_]\w*)?\$)[^]*?\k<tag>)|(?<word>[A-Za-z_][\w$]*|\d[\w.]*)|(?<punct>[-()[\];,.:=<>+*%|])/y;

const NAME = String.raw`(?:[\w$]+|"_")(?: \. (?:[\w$]+|"_"))*`;
const INDEX_COLUMN = String.raw`(?:[\w$]+|"_")(?: ASC| DESC)?(?: NULLS (?:FIRST|LAST))?`;

const FUNCTION_DEFINITION =
  /^CREATE (?:OR REPLACE )?(?:FUNCTION|PROCEDURE) [^$]* AS \$BODY\$(?: [^$]*)?$/;

// 適用時に、既存の行の走査も式の評価もしない文。
const INERT_STATEMENTS = [
  FUNCTION_DEFINITION,
  /^(?:BEGIN|COMMIT)$/,
  /^(?:GRANT|REVOKE|COMMENT ON) /,
  /^CREATE POLICY /,
  /^CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER /,
  // AS を含むもの（CREATE TABLE AS など）は問い合わせを実行しうるため除く。
  /^CREATE TABLE (?!.*\bAS\b)/,
  new RegExp(`^ALTER TABLE ${NAME} ENABLE ROW LEVEL SECURITY$`),
  // 列だけの索引に限る（式や WHERE は関数を実行しうる）。
  new RegExp(
    `^CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?${NAME} ON ${NAME} (?:USING \\w+ )?\\( ${INDEX_COLUMN}(?: , ${INDEX_COLUMN})* \\)$`,
  ),
];

const stripFunctionBodies = (sql) => {
  const bodies = [];
  let statement = [];
  const statements = [statement];

  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < sql.length) {
    const start = TOKEN.lastIndex;
    const match = TOKEN.exec(sql);
    if (!match) return sql;
    const { string, quoted, body, word, punct } = match.groups;
    if (punct === ";") statements.push((statement = []));
    else if (punct) statement.push(punct);
    else if (word) statement.push(word.toUpperCase());
    else if (quoted) statement.push('"_"');
    else if (string) statement.push("''");
    else if (body) {
      statement.push("$BODY$");
      bodies.push({ start, end: TOKEN.lastIndex });
    }
  }

  const texts = statements.map((tokens) => tokens.join(" ")).filter(Boolean);
  if (!texts.every((text) => INERT_STATEMENTS.some((pattern) => pattern.test(text)))) return sql;
  // 関数定義以外のドル引用（COMMENT の文面など）は除かず、原文のまま検査する。
  if (texts.filter((text) => FUNCTION_DEFINITION.test(text)).length !== bodies.length) return sql;

  let stripped = "";
  let cursor = 0;
  for (const { start, end } of bodies) {
    stripped += `${sql.slice(cursor, start)} `;
    cursor = end;
  }
  return stripped + sql.slice(cursor);
};

process.stdout.write(stripFunctionBodies(readFileSync(process.argv[2], "utf8")));
