#!/usr/bin/env bash
# 本番に未適用のマイグレーションのファイル名を1行ずつ出力する（`supabase link` 済みが前提）。
set -euo pipefail

if ! dry_run=$(bunx supabase db push --linked --dry-run 2>&1); then
  echo "$dry_run" >&2
  exit 1
fi
echo "$dry_run" >&2

pending=$(grep -oE '[0-9]{14}_[A-Za-z0-9_.-]*\.sql' <<< "$dry_run" | sort -u || true)
if [ -n "$pending" ]; then
  echo "$pending"
elif ! grep -qi 'up to date' <<< "$dry_run"; then
  # CLI の出力形式が変わったときに「未適用なし」と誤認しない。
  echo "::error::Could not determine pending migrations from the Supabase CLI output." >&2
  exit 1
fi
