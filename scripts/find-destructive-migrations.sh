#!/usr/bin/env bash
# 引数の SQL ファイルのうち、既知の破壊的 SQL を含むものを1行ずつ出力する。
# 本番デプロイ（deploy-database-migrations.yml）と PR の CI（ci.yml）で共用する。
set -euo pipefail

destructive_pattern='(^|[[:space:];(])(DROP[[:space:]]+[A-Z]|TRUNCATE([[:space:]]|;)|DELETE[[:space:]]+FROM|ALTER[[:space:]]+TABLE[^;]*(DROP|RENAME|ALTER[[:space:]]+(COLUMN[[:space:]]+)?[A-Z_"]+[[:space:]]+(SET[[:space:]]+DATA[[:space:]]+)?TYPE))'

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

for file in "$@"; do
  if [ ! -f "$file" ]; then
    echo "::error::Migration ${file} is not in the checked-out commit." >&2
    exit 1
  fi
  stripped=$(node "$script_dir/strip-function-bodies.mjs" "$file")
  if grep -Eiq "$destructive_pattern" <<< "$stripped"; then
    echo "$file"
  fi
done
