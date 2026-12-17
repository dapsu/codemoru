#!/usr/bin/env bash
set -u
LOOPS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
COUNT="$LOOPS_DIR/test-count.sh"
pass=0
fail=0

check() {
  local name=$1 expected_out=$2 expected_rc=$3 input=$4
  local out rc
  out=$(printf '%s' "$input" | "$COUNT" 2>/dev/null)
  rc=$?
  if [ "$rc" -eq "$expected_rc" ] && [ "$out" = "$expected_out" ]; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL [$name] expected out=$expected_out rc=$expected_rc, actual out=$out rc=$rc"
  fi
}

e=$'\033'
check "색 없음" 72 0 $' Test Files  18 passed (18)\n      Tests  72 passed (72)\n   Start at  23:03:08\n'
# 터미널에서 실행하면 vitest가 파이프 출력에도 색상 코드를 붙인다
check "색 있음" 72 0 "${e}[2m Test Files ${e}[22m ${e}[1m${e}[32m18 passed${e}[39m${e}[22m${e}[90m (18)${e}[39m
${e}[2m      Tests ${e}[22m ${e}[1m${e}[32m72 passed${e}[39m${e}[22m${e}[90m (72)${e}[39m
"
check "실패 포함" 72 0 $'      Tests  2 failed | 70 passed (72)\n'
check "Test Files 줄만" "" 1 $' Test Files  18 passed (18)\n'
check "빈 입력" "" 1 ''

echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
