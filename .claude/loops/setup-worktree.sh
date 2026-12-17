#!/usr/bin/env bash
set -u

if [ $# -lt 1 ] || [ $# -gt 2 ]; then
  echo "사용법: setup-worktree.sh <과제> [기준 브랜치=main]" >&2
  exit 4
fi
TASK=$1
BASE_BRANCH=${2:-main}
ROOT=$(git rev-parse --show-toplevel) || exit 4
cd "$ROOT" || exit 4
WT="$(dirname "$ROOT")/$(basename "$ROOT")-loop-$TASK"
BRANCH="loop/$TASK"

CLEANUP="git worktree remove --force $WT && git branch -D $BRANCH"
WT_CREATED=0

step() { echo "== $1"; }
die() {
  echo "중단: $1" >&2
  if [ "$WT_CREATED" -eq 1 ]; then
    echo "준비가 끝나지 않은 worktree가 남았습니다. 원인을 고친 뒤 정리하고 다시 실행하세요:" >&2
    echo "  $CLEANUP" >&2
  fi
  exit 1
}

step "1/7 과제와 기준 브랜치 확인"
[[ $TASK =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "과제 이름은 소문자·숫자·하이픈만 씁니다: $TASK"
git rev-parse --verify --quiet "${BASE_BRANCH}^{commit}" >/dev/null || die "기준 브랜치가 없습니다: $BASE_BRANCH"
# worktree는 기준 브랜치의 커밋에서 만들어진다. 커밋하지 않은 과제 폴더는 worktree에 나타나지 않는다.
git cat-file -e "${BASE_BRANCH}:.claude/loops/$TASK/PROMPT.md" 2>/dev/null \
  || die "$BASE_BRANCH 브랜치에 과제가 커밋돼 있지 않습니다: .claude/loops/$TASK/PROMPT.md"

step "2/7 worktree 생성: $WT ($BRANCH, $BASE_BRANCH 기준)"
if [ -e "$WT" ]; then
  if [ -f "$WT/.loop/baseline.env" ]; then
    die "이미 준비된 worktree가 있습니다: $WT. 이어서 돌리려면: $ROOT/.claude/loops/run-loop.sh $WT $TASK"
  fi
  die "준비가 끝나지 않은 worktree가 있습니다: $WT. 정리하고 다시 실행하세요: $CLEANUP"
fi
git worktree add "$WT" -b "$BRANCH" "$BASE_BRANCH" || die "worktree를 만들지 못했습니다. 브랜치 $BRANCH가 이미 있다면: git branch -D $BRANCH"
WT_CREATED=1

step "3/7 가드 테스트"
[ ! -e "$WT/.claude/settings.local.json" ] || die "worktree에 settings.local.json이 있습니다. 승인 창이 쌓은 허용 규칙이 루프의 최소 권한을 깹니다"
guard_out=$("$WT/.claude/hooks/guard.test.sh") || { printf '%s\n' "$guard_out" | tail -n 5; die "worktree 안에서 가드 테스트가 실패했습니다"; }
printf '%s\n' "$guard_out" | tail -n 1

step "4/7 환경 파일 없음 확인"
for f in "$WT"/.env "$WT"/.env.*; do
  [ -e "$f" ] || continue
  [ "$(basename "$f")" = ".env.example" ] && continue
  die "환경 파일이 있습니다: $f"
done
echo "환경 파일 없음"

step "5/7 의존성 설치"
(cd "$WT" && pnpm install --frozen-lockfile) || die "pnpm install 실패. 공급망 정책(최소 출시 기간 등) 때문이라면 우회하지 말고 원인을 확인하세요"

step "6/7 .loop 준비"
mkdir -p "$WT/.loop/logs"
printf '*\n' > "$WT/.loop/.gitignore"
cp "$WT/.claude/loops/$TASK/PROMPT.md" "$WT/.loop/PROMPT.md" || die "PROMPT.md 복사 실패"

step "7/7 기준선(typecheck, test)"
(cd "$WT" && pnpm run typecheck) || die "기준선 typecheck 실패"
test_out=$(cd "$WT" && pnpm test 2>&1) || { printf '%s\n' "$test_out" | tail -n 20; die "기준선 test 실패"; }
total=$(printf '%s\n' "$test_out" | grep -E '^[[:space:]]*Tests[[:space:]]' | grep -oE '\([0-9]+\)' | tr -d '()')
[[ $total =~ ^[0-9]+$ ]] || die "테스트 수를 읽지 못했습니다"
printf 'BASE_BRANCH=%s\nTEST_TOTAL=%s\n' "$BASE_BRANCH" "$total" > "$WT/.loop/baseline.env"
echo "TEST_TOTAL=$total"

echo
echo "준비 완료. 다른 터미널에서 관찰:"
echo "  watch -n 2 cat $WT/.loop/PROMPT.md"
echo "루프 실행(사용자가 터미널에서 직접):"
echo "  $ROOT/.claude/loops/run-loop.sh $WT $TASK"
echo "끝난 뒤 정리:"
echo "  $CLEANUP"
