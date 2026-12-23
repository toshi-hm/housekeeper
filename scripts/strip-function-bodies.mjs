import { existsSync, readFileSync } from "node:fs";

const isIdentStart = (ch) => /[A-Za-z_]/.test(ch);
const isIdentCont = (ch) => /[A-Za-z0-9_$]/.test(ch);
const isDollarTagStart = (ch) => /[A-Za-z_\u0080-\uffff]/.test(ch);
const isDollarTagCont = (ch) => /[A-Za-z0-9_\u0080-\uffff]/.test(ch);

const readDollarTag = (sql, start) => {
  if (sql[start] !== "$") return null;
  let i = start + 1;
  if (i < sql.length && sql[i] === "$") return "$$";
  if (i >= sql.length || !isDollarTagStart(sql[i])) return null;
  i += 1;
  while (i < sql.length && isDollarTagCont(sql[i])) i += 1;
  if (i < sql.length && sql[i] === "$") return sql.slice(start, i + 1);
  return null;
};

const tokenize = (sql) => {
  const tokens = [];
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];

    if (/\s/.test(ch)) {
      const start = i;
      while (i < n && /\s/.test(sql[i])) i += 1;
      tokens.push({ type: "ws", text: sql.slice(start, i), start, end: i });
      continue;
    }

    if (ch === "-" && sql[i + 1] === "-") {
      const start = i;
      i += 2;
      while (i < n && sql[i] !== "\n") i += 1;
      tokens.push({ type: "comment", text: sql.slice(start, i), start, end: i });
      continue;
    }

    if (ch === "/" && sql[i + 1] === "*") {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") {
          depth += 1;
          i += 2;
        } else if (sql[i] === "*" && sql[i + 1] === "/") {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      if (depth !== 0) return { ok: false, tokens: [] };
      tokens.push({ type: "comment", text: sql.slice(start, i), start, end: i });
      continue;
    }

    if ((ch === "E" || ch === "e") && sql[i + 1] === "'") {
      const start = i;
      i += 2;
      let closed = false;
      while (i < n) {
        if (sql[i] === "\\") {
          i += 2;
        } else if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          i += 1;
          closed = true;
          break;
        } else {
          i += 1;
        }
      }
      if (!closed) return { ok: false, tokens: [] };
      tokens.push({ type: "string", text: sql.slice(start, i), start, end: i });
      continue;
    }

    if (ch === "'") {
      const start = i;
      i += 1;
      let closed = false;
      while (i < n) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          i += 1;
          closed = true;
          break;
        } else {
          i += 1;
        }
      }
      if (!closed) return { ok: false, tokens: [] };
      tokens.push({ type: "string", text: sql.slice(start, i), start, end: i });
      continue;
    }

    if (ch === '"') {
      const start = i;
      i += 1;
      let closed = false;
      while (i < n) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2;
        } else if (sql[i] === '"') {
          i += 1;
          closed = true;
          break;
        } else {
          i += 1;
        }
      }
      if (!closed) return { ok: false, tokens: [] };
      tokens.push({ type: "qident", text: sql.slice(start, i), start, end: i });
      continue;
    }

    if (ch === "$") {
      const tag = readDollarTag(sql, i);
      if (tag !== null) {
        const start = i;
        const closeIdx = sql.indexOf(tag, i + tag.length);
        if (closeIdx === -1) return { ok: false, tokens: [] };
        i = closeIdx + tag.length;
        tokens.push({ type: "dollar", text: sql.slice(start, i), start, end: i });
        continue;
      }
    }

    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentCont(sql[i])) i += 1;
      tokens.push({ type: "word", text: sql.slice(start, i), start, end: i });
      continue;
    }

    tokens.push({ type: "punct", text: ch, start: i, end: i + 1 });
    i += 1;
  }

  return { ok: true, tokens };
};

const nextSig = (tokens, idx) => {
  let i = idx;
  while (i < tokens.length && (tokens[i].type === "ws" || tokens[i].type === "comment")) {
    i += 1;
  }
  return i;
};

const wordUpper = (token) => (token && token.type === "word" ? token.text.toUpperCase() : "");

const unquoteIdent = (token) => {
  if (token.type === "qident") {
    return token.text.slice(1, -1).replace(/""/g, '"').toLowerCase();
  }
  return token.text.toLowerCase();
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const stripComments = (tokens) => tokens.map((t) => (t.type === "comment" ? " " : t.text)).join("");

const hasInvocationOf = (strippedSql, definedNames) => {
  if (definedNames.size === 0) return false;
  const lexed = tokenize(strippedSql);
  if (!lexed.ok) return true;
  const noComments = stripComments(lexed.tokens);
  // 関数定義・権限設定・コメント付与のシグネチャ自体は呼び出しではない。
  const withoutSignatures = noComments.replace(
    /\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?|ALTER\s+|(?:GRANT|REVOKE)\b[^;]*?\bON\s+|COMMENT\s+ON\s+)(?:FUNCTION|PROCEDURE)\s+(?:(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\s*\.\s*)?(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\s*\(/gi,
    " ",
  );

  for (const name of definedNames) {
    const escaped = escapeRegex(name);
    const unquotedCall = new RegExp(`(?<![A-Za-z0-9_$])${escaped}\\s*\\(`, "i");
    const quotedCall = new RegExp(`"${escaped}"\\s*\\(`, "i");
    if (unquotedCall.test(withoutSignatures) || quotedCall.test(withoutSignatures)) {
      return true;
    }
  }
  return false;
};

export const stripFunctionBodies = (sql) => {
  const lexed = tokenize(sql);
  if (!lexed.ok) return sql;
  const { tokens } = lexed;

  const bodySpans = [];
  const definedNames = new Set();

  let i = 0;
  let atStmtStart = true;

  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type === "ws" || tok.type === "comment") {
      i += 1;
      continue;
    }

    if (atStmtStart && wordUpper(tok) === "CREATE") {
      let j = nextSig(tokens, i + 1);
      if (wordUpper(tokens[j]) === "OR") {
        const j2 = nextSig(tokens, j + 1);
        if (wordUpper(tokens[j2]) === "REPLACE") {
          j = nextSig(tokens, j2 + 1);
        }
      }

      const kind = wordUpper(tokens[j]);
      if (kind === "FUNCTION" || kind === "PROCEDURE") {
        // 関数名 ([schema.]name) を読む
        let k = nextSig(tokens, j + 1);
        if (k >= tokens.length || (tokens[k].type !== "word" && tokens[k].type !== "qident")) {
          return sql;
        }
        let nameToken = tokens[k];
        k = nextSig(tokens, k + 1);
        if (k < tokens.length && tokens[k].type === "punct" && tokens[k].text === ".") {
          k = nextSig(tokens, k + 1);
          if (k >= tokens.length || (tokens[k].type !== "word" && tokens[k].type !== "qident")) {
            return sql;
          }
          nameToken = tokens[k];
          k = nextSig(tokens, k + 1);
        }

        // 引数リスト (...) を飛ばす
        if (k >= tokens.length || tokens[k].type !== "punct" || tokens[k].text !== "(") {
          return sql;
        }
        let parenDepth = 1;
        k += 1;
        while (k < tokens.length && parenDepth > 0) {
          if (tokens[k].type === "punct" && tokens[k].text === "(") parenDepth += 1;
          else if (tokens[k].type === "punct" && tokens[k].text === ")") parenDepth -= 1;
          k += 1;
        }
        if (parenDepth !== 0) return sql;

        // 本体 (AS <literal> または BEGIN ATOMIC ... END) を探す
        let foundBody = false;
        while (k < tokens.length) {
          k = nextSig(tokens, k);
          if (k >= tokens.length) break;

          if (tokens[k].type === "punct" && tokens[k].text === ";") {
            k += 1;
            break;
          }

          if (wordUpper(tokens[k]) === "AS") {
            const litIdx = nextSig(tokens, k + 1);
            const lit = tokens[litIdx];
            if (lit && (lit.type === "dollar" || lit.type === "string")) {
              const spanStart = lit.start;
              let spanEnd = lit.end;
              let nextIdx = litIdx + 1;
              if (lit.type === "string") {
                // 改行を挟んだ連続文字列リテラルも本体の一部としてまとめる
                while (true) {
                  const peek = nextSig(tokens, nextIdx);
                  if (peek < tokens.length && tokens[peek].type === "string") {
                    spanEnd = tokens[peek].end;
                    nextIdx = peek + 1;
                  } else {
                    break;
                  }
                }
              }
              bodySpans.push({ start: spanStart, end: spanEnd });
              foundBody = true;
              k = nextIdx;
              continue;
            }
          }

          if (wordUpper(tokens[k]) === "BEGIN") {
            const atomicIdx = nextSig(tokens, k + 1);
            if (wordUpper(tokens[atomicIdx]) === "ATOMIC") {
              const spanStart = tokens[k].start;
              let depth = 1;
              let m = atomicIdx + 1;
              let spanEnd = -1;
              while (m < tokens.length && depth > 0) {
                const w = wordUpper(tokens[m]);
                if (w === "BEGIN") {
                  const afterBegin = wordUpper(tokens[nextSig(tokens, m + 1)]);
                  if (afterBegin !== "WORK" && afterBegin !== "TRANSACTION") {
                    depth += 1;
                  }
                } else if (w === "CASE") {
                  depth += 1;
                } else if (w === "END") {
                  depth -= 1;
                  if (depth === 0) {
                    spanEnd = tokens[m].end;
                    m += 1;
                    break;
                  }
                }
                m += 1;
              }
              if (depth !== 0 || spanEnd === -1) return sql;
              bodySpans.push({ start: spanStart, end: spanEnd });
              foundBody = true;
              k = m;
              continue;
            }
          }

          k += 1;
        }

        if (!foundBody) return sql;
        definedNames.add(unquoteIdent(nameToken));
        i = k;
        atStmtStart = true;
        continue;
      }
    }

    if (tok.type === "punct" && tok.text === ";") {
      atStmtStart = true;
    } else {
      atStmtStart = false;
    }
    i += 1;
  }

  if (bodySpans.length === 0) return sql;

  let stripped = "";
  let cursor = 0;
  for (const span of bodySpans) {
    stripped += sql.slice(cursor, span.start) + " ";
    cursor = span.end;
  }
  stripped += sql.slice(cursor);

  if (hasInvocationOf(stripped, definedNames)) {
    return sql;
  }

  return stripped;
};

const DESTRUCTIVE_PATTERN =
  /(^|[\s;(])(DROP\s+[A-Z]|TRUNCATE(\s|;)|DELETE\s+FROM|ALTER\s+TABLE[^;]*(DROP|RENAME|ALTER\s+(COLUMN\s+)?[A-Z_"]+\s+(SET\s+DATA\s+)?TYPE))/i;

if (import.meta.main || process.argv[1]?.endsWith("strip-function-bodies.mjs")) {
  const args = process.argv.slice(2);
  if (args[0] === "--find-destructive") {
    for (const file of args.slice(1)) {
      if (!existsSync(file)) {
        process.stderr.write(`::error::Migration ${file} is not in the checked-out commit.\n`);
        process.exit(1);
      }
      const content = readFileSync(file, "utf8");
      const stripped = stripFunctionBodies(content);
      if (stripped.split("\n").some((line) => DESTRUCTIVE_PATTERN.test(line))) {
        process.stdout.write(`${file}\n`);
      }
    }
    process.exit(0);
  }

  const filePath = args[0];
  if (!filePath) {
    process.stderr.write("Usage: node scripts/strip-function-bodies.mjs <file>\n");
    process.exit(1);
  }
  const content = readFileSync(filePath, "utf8");
  process.stdout.write(stripFunctionBodies(content));
}
