#!/usr/bin/env bash
set -u
LOOPS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
GUARD="$LOOPS_DIR/lint-zero/guard-diff.sh"
pass=0
fail=0

new_repo() {
  local dir
  dir=$(mktemp -d)
  (
    cd "$dir" || exit 1
    git init -q -b main
    git config user.email loop-test@example.com
    git config user.name loop-test
    mkdir -p src/main/storage src/renderer tests/fixtures
    printf 'export const a = 1\n' > src/a.ts
    printf '<template><p>a</p></template>\n' > src/renderer/A.vue
    printf 'CREATE TABLE a (id INTEGER);\n' > src/main/storage/001-a.sql
    printf "import { expect, test } from 'vitest'\ntest('works', () => {\n  expect(1).toBe(1)\n})\n" > tests/a.test.ts
    printf 'bundle\n' > tests/fixtures/repo.bundle
    printf '{}\n' > package.json
    git add -A
    git commit -qm base
  )
  printf '%s' "$dir"
}

check() {
  local name=$1 expected=$2 dir=$3 base=${4:-}
  local actual
  (cd "$dir" && BASE=${base:-$(git rev-parse main)} "$GUARD" >/dev/null 2>&1)
  actual=$?
  if [ "$actual" -eq "$expected" ]; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL [$name] expected=$expected actual=$actual"
  fi
  rm -rf "$dir"
}

d=$(new_repo); printf 'export const a: number = 1\n' > "$d/src/a.ts"
check "범위 안 ts 변경" 0 "$d"

d=$(new_repo); printf '<template><p>b</p></template>\n' > "$d/src/renderer/A.vue"
check "범위 안 vue 변경" 0 "$d"

d=$(new_repo); printf "import { expect, test } from 'vitest'\ntest('works', () => {\n  expect(1).toBe(1)\n  expect(2).toBe(2)\n})\n" > "$d/tests/a.test.ts"
check "expect 증가" 0 "$d"

d=$(new_repo); (cd "$d" && printf 'export const a = 2\n' > src/a.ts && git commit -qam change)
check "범위 안 커밋된 변경" 0 "$d"

d=$(new_repo); printf 'export const b = 1\n' > "$d/src/b.ts"
check "범위 안 새 파일" 0 "$d"

d=$(new_repo); printf '{"x":1}\n' > "$d/package.json"
check "범위 밖 파일 변경" 1 "$d"

d=$(new_repo); printf 'export default []\n' > "$d/eslint.config.mjs"
check "린트 설정 추가" 1 "$d"

d=$(new_repo); printf 'x\n' > "$d/scripts.ts"
check "범위 밖 새 파일" 1 "$d"

d=$(new_repo); printf 'ALTER TABLE a ADD COLUMN b TEXT;\n' >> "$d/src/main/storage/001-a.sql"
check "마이그레이션 변경" 1 "$d"

d=$(new_repo); printf 'other\n' > "$d/tests/fixtures/repo.bundle"
check "fixture 변경" 1 "$d"

d=$(new_repo); printf 'export const x = 1\n' > "$d/tests/fixtures/x.ts"
check "fixture 폴더에 새 ts" 1 "$d"

d=$(new_repo); printf '// eslint-disable-next-line\nexport const a = 1\n' > "$d/src/a.ts"
check "eslint-disable 추가" 1 "$d"

d=$(new_repo); printf '<!-- eslint-disable -->\n<template><p>a</p></template>\n' > "$d/src/renderer/A.vue"
check "vue에 eslint-disable 추가" 1 "$d"

d=$(new_repo); printf '// @ts-ignore\nexport const a = 1\n' > "$d/src/a.ts"
check "@ts-ignore 추가" 1 "$d"

d=$(new_repo); printf '// @ts-expect-error\nexport const a = 1\n' > "$d/src/a.ts"
check "@ts-expect-error 추가" 1 "$d"

d=$(new_repo); printf '// @ts-nocheck\nexport const a = 1\n' > "$d/src/a.ts"
check "@ts-nocheck 추가" 1 "$d"

d=$(new_repo); printf 'export const a = 1 as any\n' > "$d/src/a.ts"
check "as any 추가" 1 "$d"

d=$(new_repo); printf 'export const b = 1 as any\n' > "$d/src/b.ts"
check "새 파일에 as any" 1 "$d"

d=$(new_repo); printf 'export const anyone = 1 as anyone\n' > "$d/src/a.ts"
check "as anyone은 통과" 0 "$d"

d=$(new_repo); printf "import { test } from 'vitest'\ntest('works', () => {})\n" > "$d/tests/a.test.ts"
check "expect 감소" 1 "$d"

d=$(new_repo); rm "$d/tests/a.test.ts"
check "테스트 파일 삭제" 1 "$d"

d=$(new_repo); (cd "$d" && printf '{"x":1}\n' > package.json && git commit -qam out-of-scope)
check "BASE 확인 불가" 1 "$d" totally-bogus-ref

echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
