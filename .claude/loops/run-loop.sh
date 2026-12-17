#!/usr/bin/env bash
set -u

if [ $# -ne 2 ]; then
  echo "사용법: run-loop.sh <worktree 경로> <과제>" >&2
  exit 4
fi
WT=$(cd "$1" 2>/dev/null && pwd) || { echo "worktree 없음: $1" >&2; exit 4; }
TASK=$2
TASK_DIR="$WT/.claude/loops/$TASK"
for f in "$TASK_DIR/task.env" "$TASK_DIR/verify.sh" "$WT/.loop/PROMPT.md"; do
  [ -f "$f" ] || { echo "필요한 파일 없음: $f" >&2; exit 4; }
done

# shellcheck source=/dev/null
. "$TASK_DIR/task.env"
CLAUDE_BIN=${CLAUDE_BIN:-claude}
DISALLOWED="Bash(git push:*)${DISALLOWED_TOOLS:+,$DISALLOWED_TOOLS}"
model_args=()
[ -n "${MODEL:-}" ] && model_args=(--model "$MODEL")
cd "$WT" || exit 4
mkdir -p .loop/logs

no_progress=0
i=1
while [ "$i" -le "$MAX_ITERATIONS" ]; do
  before=$(git rev-parse HEAD)
  log=".loop/logs/iter-$i.log"

  # bash 3.2는 set -u에서 빈 배열 "${a[@]}"를 unbound로 본다. 비어 있으면 아무것도 넘기지 않도록 ${a[@]+...}로 감싼다.
  # 루프는 구독 로그인으로만 돈다. 셸에 키가 있으면 claude가 유료 API로 과금하므로 넘기지 않는다.
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN -u ANTHROPIC_BASE_URL \
    "$CLAUDE_BIN" -p "$(cat .loop/PROMPT.md)" ${model_args[@]+"${model_args[@]}"} \
    --allowedTools "$ALLOWED_TOOLS" \
    --disallowedTools "$DISALLOWED" \
    --permission-mode dontAsk \
    --max-budget-usd "$BUDGET_USD" > "$log" 2>&1
  claude_rc=$?

  claude_note=""
  if grep -q 'Exceeded USD budget' "$log"; then
    claude_note="예산 상한(${BUDGET_USD}달러) 도달로 중간에 끊김"
  elif [ "$claude_rc" -ne 0 ]; then
    claude_note="claude 비정상 종료(exit $claude_rc), 로그 확인: $log"
  fi

  # 에이전트는 마지막 줄을 **BLOCKED: …**나 `DONE`처럼 꾸미거나 CR·공백을 붙이기도 한다. 판정 전에 걷어 낸다.
  last=$(grep -v '^[[:space:]]*$' "$log" | tail -n 1 | tr -d '\r' \
    | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//; s/^(\*\*|`)+//; s/(\*\*|`)+$//; s/^[[:space:]]+//; s/[[:space:]]+$//')
  after=$(git rev-parse HEAD)
  if [ "$before" = "$after" ]; then
    no_progress=$((no_progress + 1))
    commit="커밋 없음"
  else
    no_progress=0
    commit="커밋: $(git log -1 --format=%s)"
  fi

  case "$last" in
    BLOCKED:*)
      echo "[$i/$MAX_ITERATIONS] $last | $commit | claude_exit=$claude_rc"
      echo "사람 호출: 에이전트가 막혔다고 보고했습니다" >&2
      exit 2
      ;;
  esac

  verify_out=$("$TASK_DIR/verify.sh" 2>&1)
  verify_rc=$?
  printf '%s\n' "$verify_out" > ".loop/logs/iter-$i.verify.log"
  verify_last=$(printf '%s\n' "$verify_out" | grep -v '^[[:space:]]*$' | tail -n 1)
  if [ "$verify_rc" -eq 0 ]; then verdict="통과"; else verdict="실패"; fi
  echo "[$i/$MAX_ITERATIONS] 마지막 줄: $last | 검증: $verdict ($verify_last) | $commit | claude_exit=$claude_rc${claude_note:+ | $claude_note}"

  if [ "$verify_rc" -eq 0 ]; then
    # verify.sh는 작업 트리를 본다. 마지막 수정이 커밋되지 않았으면 머지할 브랜치에 빠지므로 완료로 보지 않는다.
    if [ -n "$(git status --porcelain)" ]; then
      echo "검증은 통과했지만 커밋 안 된 변경이 있습니다. 계속합니다"
    else
      if [ "$last" = "DONE" ]; then
        echo "완료: DONE 선언과 검증 통과"
      else
        echo "완료: 검증 통과(신호 없음)"
      fi
      exit 0
    fi
  fi
  [ "$verify_rc" -ne 0 ] && [ "$last" = "DONE" ] && echo "DONE 선언했지만 검증 실패, 계속합니다"

  if [ "$no_progress" -ge 2 ]; then
    echo "사람 호출: 2회 연속 새 커밋이 없습니다(진전 없음)${claude_note:+. 직전 반복: $claude_note}" >&2
    exit 3
  fi
  i=$((i + 1))
done

echo "사람 호출: ${MAX_ITERATIONS}회에 도달했습니다" >&2
exit 1
