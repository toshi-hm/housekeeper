#!/usr/bin/env bash
# 引数の SQL ファイルのうち、既知の破壊的 SQL を含むものを1行ずつ出力する。
# 本番デプロイ（deploy-database-migrations.yml）と PR の CI（ci.yml）で共用する。
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

if [ "$#" -eq 0 ]; then
  exit 0
fi

exec node "$script_dir/strip-function-bodies.mjs" --find-destructive "$@"
