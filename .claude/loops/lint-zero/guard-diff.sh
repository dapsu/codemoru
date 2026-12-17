#!/usr/bin/env bash
set -u
if [ -z "${BASE:-}" ]; then
  base_branch=$(sed -n 's/^BASE_BRANCH=//p' .loop/baseline.env 2>/dev/null)
  BASE=$(git merge-base "${base_branch:-main}" HEAD 2>/dev/null)
fi
# BASE를 못 찾으면 아래 git 명령이 모두 빈 결과를 내서 위반을 놓친다. 통과시키지 말고 막는다.
if ! git rev-parse --verify --quiet "${BASE}^{commit}" >/dev/null; then
  echo "GUARD: BASE 확인 불가: ${BASE:-비어 있음}"
  exit 1
fi

# 린트는 코드 파일만 고쳐서 없앤다. 설정, 마이그레이션(.sql), fixture, 스크립트는 범위 밖이다.
allowed_re='^(src|tests)/.+\.(ts|vue)$'
fixture_re='^tests/fixtures/'
test_file_re='^tests/.+\.test\.ts$'
suppress_re='eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|as any([^[:alnum:]_]|$)'
test_call_re='(^|[^[:alnum:]_])(describe|it|test|expect)\('

fail=0
violation() {
  echo "GUARD: $1"
  fail=1
}

untracked=$(git ls-files --others --exclude-standard)
changed=$( { git diff --name-only "$BASE"; printf '%s\n' "$untracked"; } | sort -u)
while IFS= read -r f; do
  [ -z "$f" ] && continue
  if [[ ! $f =~ $allowed_re || $f =~ $fixture_re ]]; then
    violation "범위 밖 변경: $f"
  fi
done <<< "$changed"

while IFS= read -r f; do
  [ -z "$f" ] && continue
  [[ $f =~ $test_file_re ]] && violation "테스트 파일 삭제: $f"
done <<< "$(git diff --name-only --diff-filter=D "$BASE")"

added_lines=$(git diff "$BASE" | grep -E '^\+' | grep -vE '^\+\+\+ ')
while IFS= read -r f; do
  [ -z "$f" ] && continue
  added_lines="$added_lines
$(cat "$f")"
done <<< "$untracked"
if printf '%s\n' "$added_lines" | grep -qE "$suppress_re"; then
  violation "억누르기 추가(eslint-disable, @ts-ignore, @ts-expect-error, @ts-nocheck, as any)"
fi

base_calls=$(git grep -ohE "$test_call_re" "$BASE" -- ':(glob)tests/**/*.test.ts' | wc -l | tr -d ' ')
current_calls=$(find tests -path tests/fixtures -prune -o -name '*.test.ts' -type f -print0 2>/dev/null | xargs -0 cat 2>/dev/null | grep -oE "$test_call_re" | wc -l | tr -d ' ')
if [ "$current_calls" -lt "$base_calls" ]; then
  violation "테스트 호출(describe/it/test/expect) 감소: $base_calls → $current_calls"
fi

[ "$fail" -eq 0 ] && echo "GUARD: 통과"
exit "$fail"
