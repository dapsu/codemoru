#!/usr/bin/env bash
set -u
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git rev-parse --show-toplevel)" || exit 2

usage() {
  echo "사용법: tools.sh lint [경로...] | typecheck | test [경로...] | precommit" >&2
  exit 2
}

test_checked() {
  local out rc total baseline
  out=$(cd "$ROOT" && pnpm exec vitest run 2>&1)
  rc=$?
  printf '%s\n' "$out" | grep -E '^[[:space:]]*(Test Files|Tests)[[:space:]]'
  total=$(printf '%s\n' "$out" | grep -E '^[[:space:]]*Tests[[:space:]]' | grep -oE '\([0-9]+\)' | tr -d '()')
  baseline=$(sed -n 's/^TEST_TOTAL=//p' "$ROOT/.loop/baseline.env" 2>/dev/null)
  if [ "$rc" -ne 0 ]; then
    echo "TEST: 실패"
    return 1
  fi
  if [ -z "$baseline" ] || [ "$total" != "$baseline" ]; then
    echo "TEST: 테스트 수 불일치(현재 ${total:-?}, 기준선 ${baseline:-없음})"
    return 1
  fi
  echo "TEST: 통과($total)"
}

# 인자를 eslint·vitest에 그대로 넘기면 --config, --plugin, --globalSetup 같은 옵션으로 임의 코드를 실행할 수 있다.
# 그래서 모든 인자는 src 또는 tests 아래 경로여야 하고, 옵션(-로 시작)은 받지 않는다.
check_paths() {
  local name=$1 f
  shift
  for f in "$@"; do
    if [[ $f == -* || ! $f =~ ^(src|tests)/[^[:space:]]+$ || $f == *..* || $f == tests/fixtures/* ]]; then
      echo "$name 거부: $f (src 또는 tests 아래 경로만, 옵션·fixture 불가)" >&2
      exit 2
    fi
  done
}

cmd=${1:-}
[ $# -gt 0 ] && shift

case "$cmd" in
  lint)
    if [ $# -eq 0 ]; then
      cd "$ROOT" && pnpm exec eslint . --max-warnings 0
    else
      check_paths lint "$@"
      cd "$ROOT" && pnpm exec eslint --max-warnings 0 "$@"
    fi
    ;;
  typecheck)
    [ $# -eq 0 ] || usage
    cd "$ROOT" && pnpm exec vue-tsc --noEmit
    ;;
  test)
    if [ $# -eq 0 ]; then
      cd "$ROOT" && pnpm exec vitest run
    else
      check_paths test "$@"
      cd "$ROOT" && pnpm exec vitest run "$@"
    fi
    ;;
  precommit)
    [ $# -eq 0 ] || usage
    rc=0
    (cd "$ROOT" && "$SCRIPT_DIR/guard-diff.sh") || rc=1
    if (cd "$ROOT" && pnpm exec vue-tsc --noEmit); then echo "TYPECHECK: 통과"; else echo "TYPECHECK: 실패"; rc=1; fi
    test_checked || rc=1
    if [ "$rc" -eq 0 ]; then echo "PRECOMMIT: 통과"; else echo "PRECOMMIT: 실패"; fi
    exit "$rc"
    ;;
  *)
    usage
    ;;
esac
