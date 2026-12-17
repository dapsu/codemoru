#!/usr/bin/env bash
command -v jq >/dev/null 2>&1 || { echo "guard: jq 없음 — 가드 비활성" >&2; exit 1; }
cmd=$(jq -r '.tool_input.command // empty' 2>/dev/null) || exit 0
[ -z "$cmd" ] && exit 0

block() {
  echo "차단: $1" >&2
  exit 2
}

# macOS 기본 bash 3.2에서 돈다. 연관 배열, ${var,,} 같은 bash 4 문법을 쓰지 않는다.
shopt -s nocasematch

word_start='(^|[^[:alnum:]_-])'
arg_end='([[:space:]]|$)'
q='["'"'"']?'
pc='[^[:space:]"'"'"']'
# 구절 맨 앞의 명령 이름을 본다. 환경 변수 대입, npx·pnpm exec, 경로가 앞에 붙어도 잡는다.
# 맨 앞만 보므로 커밋 메시지나 grep 인자 속 단어는 걸리지 않는다.
clause_cmd='^[[:space:]]*([[:alpha:]_][[:alnum:]_]*=[^[:space:]]*[[:space:]]+)*((npx|pnpm[[:space:]]+exec|pnpm[[:space:]]+dlx)[[:space:]]+)?([^[:space:]]*/)?'

push_re="${word_start}git[[:space:]]+push${arg_end}"

server_script="(dev|start|preview)(:[^[:space:]]+)?${arg_end}"
pnpm_opts='([[:space:]]+(--filter|-F|-C|--dir|-w|--workspace-root|-r|--recursive|--parallel)((=|[[:space:]]+)[^-[:space:]][^[:space:]]*)?)*'
pnpm_start_re="${word_start}pnpm${pnpm_opts}[[:space:]]+(run[[:space:]]+)?${server_script}"
npm_yarn_start_re="${word_start}(npm|yarn)[[:space:]]+(run[[:space:]]+)?${server_script}"
electron_re="${clause_cmd}electron${arg_end}"
electron_vite_re="${word_start}electron-vite[[:space:]]+(dev|preview)${arg_end}"

app_data_re='Application\\?[[:space:]]Support/CodeMoru'
keychain_re="${clause_cmd}security${arg_end}"
provider_re="${clause_cmd}(claude|codex)${arg_end}"
provider_info_re="${clause_cmd}(claude|codex)[[:space:]]+(--version|-v|--help|-h)[[:space:]]*$"
paid_env_re='(^|[[:space:]])(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|OPENAI_API_KEY|OPENAI_BASE_URL)='

package_manager_re="${word_start}(npm|pnpm|yarn)${arg_end}"
bypass_re='(min(imum)?[-_]release[-_]age|exclude[-_]newer|ignore[-_]scripts|(--|:)registry|config[[:space:]]+set|(^|[[:space:]])set[[:space:]]+registry)'
env_bypass_re='(^|[^[:alnum:]_])(npm|pnpm|yarn)_[[:alnum:]_]*(release_age|exclude_newer|ignore_scripts|registry)[[:space:]]*='

protected_path="${q}((${pc}*/)?\.npmrc|(${pc}*/)?\.env(\.${pc}+)?|(${pc}*/)?tests/fixtures/repo\.bundle)${q}"
protected_write_re="(>>?[[:space:]]*${protected_path}${arg_end}|tee([[:space:]]+[^[:space:]]+)*[[:space:]]+${protected_path}${arg_end}|sed[[:space:]]+-i.*[[:space:]]${protected_path}${arg_end}|${word_start}(cp|mv|ln|install)([[:space:]]+[^[:space:]]+)*[[:space:]]+${protected_path}[[:space:]]*$|git[[:space:]]+bundle[[:space:]]+create[[:space:]]+${protected_path}${arg_end})"

# 규칙은 구절(줄바꿈, ;, &&, ||, |로 나뉜 단위)마다 판정한다. 명령 전체로 보면 서로 다른 구절의 단어가 엮여 오탐이 난다.
# 백슬래시 줄 이음은 한 명령이므로 먼저 이어 붙인다. 이어 붙이지 않으면 `pnpm install \` + `--ignore-scripts=false`가 두 구절로 갈려 빠져나간다.
line_continuation=$'\\\n'
cmd=${cmd//"$line_continuation"/ }
clauses=$(printf '%s\n' "$cmd" | awk '{ gsub(/&&|\|\||;|\|/, "\n"); print }')

while IFS= read -r clause; do
  if [[ $clause =~ $push_re ]]; then
    block "push는 사용자가 직접 합니다"
  fi
  if [[ $clause =~ $pnpm_start_re || $clause =~ $npm_yarn_start_re || $clause =~ $electron_re || $clause =~ $electron_vite_re ]]; then
    block "앱을 직접 띄우지 않습니다. 실제 프로필과 제공사 연결을 건드립니다. typecheck·test·build로 검증하고, 화면 확인은 임시 프로필을 쓰는 pnpm test:workspace나 사용자에게 요청하세요"
  fi
  if [[ $clause =~ $app_data_re ]]; then
    block "실제 앱 데이터 폴더는 건드리지 않습니다. 임시 폴더와 fixture를 쓰세요"
  fi
  if [[ $clause =~ $keychain_re ]]; then
    block "키체인은 건드리지 않습니다. 사용자에게 요청하세요"
  fi
  if [[ $clause =~ $provider_re && ! $clause =~ $provider_info_re ]]; then
    block "제공사 CLI를 직접 실행하지 않습니다. 자동 검사는 가짜 제공사를 쓰고, 실계정 확인은 사용자가 합니다"
  fi
  if [[ $clause =~ $paid_env_re ]]; then
    block "유료 연결 환경 변수를 설정하지 않습니다. 사용자에게 요청하세요"
  fi
  if [[ ($clause =~ $package_manager_re && $clause =~ $bypass_re) || $clause =~ $env_bypass_re ]]; then
    block "공급망 정책 우회 금지. 사용자에게 알리고 멈추세요"
  fi
  # 예시 파일은 보호 대상이 아니다. `cp .env.example .env`는 막아야 하므로 구절을 통과시키지 않고 예시 파일 이름만 가린다.
  writable=${clause//.env.example/_env_example_}
  if [[ $writable =~ $protected_write_re ]]; then
    block "이 파일은 수정하지 않습니다(.npmrc, .env, 고정 fixture). 사용자에게 요청하세요"
  fi
done <<< "$clauses"
exit 0
