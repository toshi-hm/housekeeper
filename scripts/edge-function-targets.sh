#!/usr/bin/env bash
# デプロイ対象の Edge Function 名を1行ずつ出力する。
# 使い方: edge-function-targets.sh <最後にデプロイしたコミット（空なら全 Function）> <対象コミット>
set -euo pipefail

base=$1
target=$2

list_all() {
  for dir in supabase/functions/*/; do
    name=$(basename "$dir")
    if [ "$name" != "_shared" ]; then echo "$name"; fi
  done
}

if [ -z "$base" ]; then
  list_all
  exit 0
fi

# 古い実行の再実行で、本番を過去のコードへ戻さない。
if git merge-base --is-ancestor "$target" "$base"; then
  echo "$target is already covered by the last deployment ($base)." >&2
  exit 0
fi

# git diff が失敗したら「変更なし」とせず、ここで終了する。
# --no-renames: Function 間でファイルを移したとき、移動元も対象にする。
changed=$(git diff --name-only --no-renames "$base" "$target" -- supabase/functions supabase/config.toml deno.json)

# 共有コードや設定（verify_jwt・依存の版）の変更は影響範囲が読めないため、全 Function を対象にする。
if grep -qE '^(supabase/functions/_shared/|supabase/config\.toml$|deno\.json$)' <<< "$changed"; then
  list_all
  exit 0
fi

awk -F/ 'NF > 3 { print $3 }' <<< "$changed" | sort -u | while IFS= read -r name; do
  # 削除された Function はデプロイできないため除く。
  if [ -d "supabase/functions/$name" ]; then echo "$name"; fi
done
