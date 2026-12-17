#!/usr/bin/env bash
set -u
LOOPS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUN_LOOP="$LOOPS_DIR/run-loop.sh"
pass=0
fail=0

# 가짜 claude: 호출마다 $FAKE_DIR/script의 N번째 줄("마지막 줄|yes·no·dirty[|종료 코드]")을 따른다.
# yes면 커밋을 만들고, dirty면 커밋하지 않은 변경만 남긴다.
write_fake_claude() {
  cat > "$1/fake-claude" <<'EOF'
#!/usr/bin/env bash
n=$(( $(cat "$FAKE_DIR/calls" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$FAKE_DIR/calls"
printf '%s\n' "$@" > "$FAKE_DIR/args-$n"
env > "$FAKE_DIR/env-$n"
line=$(sed -n "${n}p" "$FAKE_DIR/script")
IFS='|' read -r last make_commit rc <<< "$line"
if [ "$make_commit" = "yes" ]; then
  echo "$n" >> work.txt
  git add work.txt
  git commit -qm "iter $n"
elif [ "$make_commit" = "dirty" ]; then
  echo "$n" >> work.txt
fi
echo "작업 로그"
echo "$last"
exit "${rc:-0}"
EOF
  chmod +x "$1/fake-claude"
}

# 가짜 과제: verify.sh는 호출마다 $FAKE_DIR/verify의 N번째 줄(pass 또는 fail)을 따른다.
new_env() {
  local dir fake max=$1
  dir=$(mktemp -d)
  fake="$dir/fake"
  mkdir -p "$fake" "$dir/wt/.claude/loops/fake" "$dir/wt/.loop"
  (
    cd "$dir/wt" || exit 1
    git init -q -b main
    git config user.email loop-test@example.com
    git config user.name loop-test
    echo base > work.txt
    printf '.claude/\n.loop/\n' > .gitignore
    git add work.txt .gitignore
    git commit -qm base
  )
  printf 'MAX_ITERATIONS=%s\nBUDGET_USD=1\nALLOWED_TOOLS="Read Edit"\n' "$max" > "$dir/wt/.claude/loops/fake/task.env"
  cat > "$dir/wt/.claude/loops/fake/verify.sh" <<'EOF'
#!/usr/bin/env bash
n=$(( $(cat "$FAKE_DIR/verify-calls" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$FAKE_DIR/verify-calls"
result=$(sed -n "${n}p" "$FAKE_DIR/verify")
echo "LINT_REMAINING=$n"
[ "$result" = "pass" ]
EOF
  chmod +x "$dir/wt/.claude/loops/fake/verify.sh"
  echo "prompt" > "$dir/wt/.loop/PROMPT.md"
  write_fake_claude "$fake"
  printf '%s' "$dir"
}

run_case() {
  local name=$1 expected=$2 dir=$3 expected_calls=$4
  local actual calls
  FAKE_DIR="$dir/fake" CLAUDE_BIN="$dir/fake/fake-claude" "$RUN_LOOP" "$dir/wt" fake >/dev/null 2>&1
  actual=$?
  calls=$(cat "$dir/fake/calls" 2>/dev/null || echo 0)
  if [ "$actual" -eq "$expected" ] && [ "$calls" -eq "$expected_calls" ]; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL [$name] expected exit=$expected calls=$expected_calls, actual exit=$actual calls=$calls"
  fi
}

d=$(new_env 10); printf 'DONE|yes\n' > "$d/fake/script"; printf 'pass\n' > "$d/fake/verify"
run_case "DONE + 검증 통과" 0 "$d" 1
args="$d/fake/args-1"
for expected_arg in "-p" "--allowedTools" "Read Edit" "--disallowedTools" "Bash(git push:*)" "--permission-mode" "dontAsk" "--max-budget-usd" "1"; do
  if grep -qxF -- "$expected_arg" "$args"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [claude 인자] 없음: $expected_arg"; fi
done
for forbidden_arg in "--bare" "--dangerously-skip-permissions" "--model"; do
  if grep -qxF -- "$forbidden_arg" "$args"; then fail=$((fail + 1)); echo "FAIL [claude 인자] 있으면 안 됨: $forbidden_arg"; else pass=$((pass + 1)); fi
done
if [ -f "$d/wt/.loop/logs/iter-1.log" ] && [ -f "$d/wt/.loop/logs/iter-1.verify.log" ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [로그 파일] iter-1 로그 없음"; fi
rm -rf "$d"

d=$(new_env 10); printf 'DONE|yes\nDONE|yes\n' > "$d/fake/script"; printf 'fail\npass\n' > "$d/fake/verify"
run_case "DONE + 검증 실패 후 통과" 0 "$d" 2; rm -rf "$d"

d=$(new_env 10); printf 'working|yes\n' > "$d/fake/script"; printf 'pass\n' > "$d/fake/verify"
run_case "신호 없음 + 검증 통과" 0 "$d" 1; rm -rf "$d"

d=$(new_env 10); printf 'working|yes\nBLOCKED: 타입을 모르겠음|no\n' > "$d/fake/script"; printf 'fail\n' > "$d/fake/verify"
run_case "BLOCKED" 2 "$d" 2; rm -rf "$d"

d=$(new_env 10); printf '**BLOCKED: 굵게 꾸밈**|no\n' > "$d/fake/script"; printf 'fail\nfail\n' > "$d/fake/verify"
run_case "BLOCKED 굵게" 2 "$d" 1; rm -rf "$d"

d=$(new_env 10); printf '`BLOCKED: 백틱`|no\n' > "$d/fake/script"; printf 'fail\nfail\n' > "$d/fake/verify"
run_case "BLOCKED 백틱" 2 "$d" 1; rm -rf "$d"

d=$(new_env 10); printf 'BLOCKED: 줄끝 CR\r|no\n' > "$d/fake/script"; printf 'fail\nfail\n' > "$d/fake/verify"
run_case "BLOCKED CR" 2 "$d" 1; rm -rf "$d"

d=$(new_env 10); printf '   BLOCKED: 앞뒤 공백   |no\n' > "$d/fake/script"; printf 'fail\nfail\n' > "$d/fake/verify"
run_case "BLOCKED 앞뒤 공백" 2 "$d" 1; rm -rf "$d"

d=$(new_env 10); printf 'working|no\nworking|no\n' > "$d/fake/script"; printf 'fail\nfail\n' > "$d/fake/verify"
run_case "2회 연속 커밋 없음" 3 "$d" 2; rm -rf "$d"

d=$(new_env 10); printf 'working|no\nworking|yes\nworking|no\nworking|no\n' > "$d/fake/script"; printf 'fail\nfail\nfail\nfail\n' > "$d/fake/verify"
run_case "커밋이 끼면 진전 카운터 초기화" 3 "$d" 4; rm -rf "$d"

d=$(new_env 3); printf 'working|yes\nworking|yes\nworking|yes\n' > "$d/fake/script"; printf 'fail\nfail\nfail\n' > "$d/fake/verify"
run_case "횟수 상한 도달" 1 "$d" 3; rm -rf "$d"

d=$(new_env 10); printf 'DONE|dirty\nDONE|yes\n' > "$d/fake/script"; printf 'pass\npass\n' > "$d/fake/verify"
run_case "검증 통과 + 커밋 안 된 변경이면 계속" 0 "$d" 2; rm -rf "$d"

d=$(new_env 10); printf 'Error: Exceeded USD budget (1)|no|1\nError: Exceeded USD budget (1)|no|1\n' > "$d/fake/script"; printf 'fail\nfail\n' > "$d/fake/verify"
out=$(FAKE_DIR="$d/fake" CLAUDE_BIN="$d/fake/fake-claude" "$RUN_LOOP" "$d/wt" fake 2>&1)
if [ $? -eq 3 ] && printf '%s' "$out" | grep -q '예산 상한'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [예산 초과 원인 표시] exit 3과 '예산 상한' 출력이 아님"; fi
rm -rf "$d"

d=$(new_env 10); printf 'crash|no|7\ncrash|no|7\n' > "$d/fake/script"; printf 'fail\nfail\n' > "$d/fake/verify"
out=$(FAKE_DIR="$d/fake" CLAUDE_BIN="$d/fake/fake-claude" "$RUN_LOOP" "$d/wt" fake 2>&1)
if [ $? -eq 3 ] && printf '%s' "$out" | grep -q 'claude 비정상 종료(exit 7)'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [claude 오류 원인 표시] exit 3과 '비정상 종료(exit 7)' 출력이 아님"; fi
rm -rf "$d"

d=$(new_env 10); printf 'DISALLOWED_TOOLS="Edit(x/**)"\n' >> "$d/wt/.claude/loops/fake/task.env"
printf 'DONE|yes\n' > "$d/fake/script"; printf 'pass\n' > "$d/fake/verify"
run_case "DISALLOWED_TOOLS 추가" 0 "$d" 1
if grep -qxF -- "Bash(git push:*),Edit(x/**)" "$d/fake/args-1"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [DISALLOWED_TOOLS] push 차단 뒤에 이어 붙지 않음"; fi
rm -rf "$d"

d=$(new_env 10); printf 'MODEL=sonnet\n' >> "$d/wt/.claude/loops/fake/task.env"
printf 'DONE|yes\n' > "$d/fake/script"; printf 'pass\n' > "$d/fake/verify"
run_case "MODEL 지정" 0 "$d" 1
if grep -A1 -xF -- "--model" "$d/fake/args-1" | grep -qxF sonnet; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [MODEL] --model sonnet이 넘어가지 않음"; fi
rm -rf "$d"

# 루프는 구독 로그인으로만 돈다. 셸에 유료 연결 환경 변수가 있어도 claude에 넘기지 않는다.
d=$(new_env 10); printf 'DONE|yes\n' > "$d/fake/script"; printf 'pass\n' > "$d/fake/verify"
ANTHROPIC_API_KEY=fake ANTHROPIC_AUTH_TOKEN=fake ANTHROPIC_BASE_URL=http://fake.invalid \
  FAKE_DIR="$d/fake" CLAUDE_BIN="$d/fake/fake-claude" "$RUN_LOOP" "$d/wt" fake >/dev/null 2>&1
if [ -f "$d/fake/env-1" ] && ! grep -qE '^ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)=' "$d/fake/env-1"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [유료 환경 변수] claude에 넘어감"; fi
if grep -q '^FAKE_DIR=' "$d/fake/env-1" 2>/dev/null; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [환경 변수] 나머지 변수가 넘어가지 않음"; fi
rm -rf "$d"

"$RUN_LOOP" >/dev/null 2>&1
if [ $? -eq 4 ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [인자 없음] exit 4 아님"; fi

d=$(new_env 10); rm "$d/wt/.loop/PROMPT.md"
FAKE_DIR="$d/fake" CLAUDE_BIN="$d/fake/fake-claude" "$RUN_LOOP" "$d/wt" fake >/dev/null 2>&1
if [ $? -eq 4 ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [PROMPT 없음] exit 4 아님"; fi
rm -rf "$d"

echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
