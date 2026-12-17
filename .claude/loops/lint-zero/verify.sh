#!/usr/bin/env bash
set -u
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git rev-parse --show-toplevel)" || exit 1

rc=0
"$SCRIPT_DIR/tools.sh" precommit || rc=1

remaining=$(cd "$ROOT" && pnpm exec eslint . --max-warnings 0 -f json 2>/dev/null | jq '[.[] | .errorCount + .warningCount] | add // 0' 2>/dev/null)
if [[ ! $remaining =~ ^[0-9]+$ ]]; then
  echo "LINT: 결과를 읽지 못함"
  remaining="?"
  rc=1
elif [ "$remaining" -ne 0 ]; then
  rc=1
fi

echo "LINT_REMAINING=$remaining"
exit "$rc"
