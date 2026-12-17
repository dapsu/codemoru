#!/usr/bin/env bash
command -v jq >/dev/null 2>&1 || { echo "guard: jq 없음 — 가드 비활성" >&2; exit 1; }
path=$(jq -r '.tool_input.file_path // empty' 2>/dev/null) || exit 0
[ -z "$path" ] && exit 0

block() {
  echo "차단: 이 파일은 수정하지 않습니다($1). 사용자에게 요청하세요" >&2
  exit 2
}

shopt -s nocasematch

case "$(basename "$path")" in
  .env.example) ;;
  .npmrc) block ".npmrc" ;;
  .env|.env.*) block "환경 파일" ;;
esac
case "$path" in
  tests/fixtures/repo.bundle|*/tests/fixtures/repo.bundle) block "고정 fixture" ;;
  *"Application Support/CodeMoru"*) block "실제 앱 데이터" ;;
esac
exit 0
