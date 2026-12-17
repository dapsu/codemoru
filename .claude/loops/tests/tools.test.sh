#!/usr/bin/env bash
set -u
LOOPS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="$LOOPS_DIR/lint-zero/tools.sh"
pass=0
fail=0

REPO=$(mktemp -d)
STUB_BIN=$(mktemp -d)
PNPM_LOG="$STUB_BIN/pnpm.log"
(cd "$REPO" && git init -q -b main && mkdir -p src tests)
# 가짜 pnpm: 받은 인자를 기록하고 성공한다. 거부해야 할 호출이 pnpm까지 가는지 확인하는 용도.
printf '#!/usr/bin/env bash\necho "$*" >> "%s"\n' "$PNPM_LOG" > "$STUB_BIN/pnpm"
chmod +x "$STUB_BIN/pnpm"

run_tools() {
  : > "$PNPM_LOG"
  (cd "$REPO" && PATH="$STUB_BIN:$PATH" "$TOOLS" "$@" >/dev/null 2>&1)
}

rejects() {
  local name=$1
  shift
  local actual
  run_tools "$@"
  actual=$?
  if [ "$actual" -eq 2 ] && [ ! -s "$PNPM_LOG" ]; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL [$name] expected exit=2 and no pnpm call, actual exit=$actual pnpm=$(cat "$PNPM_LOG")"
  fi
}

calls() {
  local name=$1 expected_call=$2
  shift 2
  local actual
  run_tools "$@"
  actual=$?
  if [ "$actual" -eq 0 ] && grep -qxF -- "$expected_call" "$PNPM_LOG"; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL [$name] expected exit=0 and pnpm '$expected_call', actual exit=$actual pnpm=$(cat "$PNPM_LOG")"
  fi
}

rejects "명령 없음"
rejects "알 수 없는 명령" deploy
rejects "lint 옵션 주입" lint --rulesdir=/tmp/evil-rules
rejects "lint config 주입" lint --config=/tmp/evil.js src/a.ts
rejects "lint plugin 주입" lint src/a.ts --plugin=evil
rejects "lint fix" lint --fix src/a.ts
rejects "lint 범위 밖" lint package.json
rejects "lint 설정 파일" lint eslint.config.mjs
rejects "lint 상위 경로" lint ../x.ts
rejects "lint .. 우회" lint src/../package.json
rejects "lint fixture" lint tests/fixtures/x.ts
rejects "lint 하나라도 범위 밖" lint src/a.ts vitest.config.ts
rejects "test 옵션 주입" test --config=/tmp/evil.config.ts
rejects "test globalSetup 주입" test tests/a.test.ts --globalSetup=/tmp/evil.ts
rejects "test 상위 경로" test ../x.test.ts
rejects "test 범위 밖" test node_modules/x.test.ts
rejects "typecheck 인자" typecheck --project /tmp/evil.json

calls "lint 전체" 'exec eslint . --max-warnings 0' lint
calls "lint 파일" 'exec eslint --max-warnings 0 src/a.ts tests/a.test.ts' lint src/a.ts tests/a.test.ts
calls "lint vue" 'exec eslint --max-warnings 0 src/renderer/App.vue' lint src/renderer/App.vue
calls "test 전체" 'exec vitest run' test
calls "test 경로" 'exec vitest run tests/a.test.ts' test tests/a.test.ts
calls "typecheck" 'exec vue-tsc --noEmit' typecheck

rm -rf "$REPO" "$STUB_BIN"
echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
