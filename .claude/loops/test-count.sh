#!/usr/bin/env bash
# vitest 출력(stdin)에서 전체 테스트 수를 읽어 출력한다. 못 읽으면 exit 1.
# 터미널에서 실행하면 vitest가 파이프 출력에도 색상 코드를 붙이므로 먼저 걷어 낸다.
esc=$'\033'
total=$(sed -E "s/${esc}\\[[0-9;]*m//g" \
  | grep -E '^[[:space:]]*Tests[[:space:]]' \
  | grep -oE '\([0-9]+\)' | tail -n 1 | tr -d '()')
[[ $total =~ ^[0-9]+$ ]] || exit 1
echo "$total"
