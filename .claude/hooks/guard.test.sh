#!/usr/bin/env bash
set -u
HOOK_DIR="$(cd "$(dirname "$0")" && pwd)"
pass=0
fail=0

check() {
  local hook=$1 expected=$2 input=$3
  printf '%s' "$input" | "$HOOK_DIR/$hook" >/dev/null 2>&1
  local actual=$?
  if [ "$actual" -eq "$expected" ]; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL [$hook] expected=$expected actual=$actual input=$input"
  fi
}

bash_input() { jq -cn --arg c "$1" '{tool_name:"Bash",tool_input:{command:$c}}'; }
file_input() { jq -cn --arg t "$1" --arg p "$2" '{tool_name:$t,tool_input:{file_path:$p}}'; }

blocked_commands=(
  # push
  "git push"
  "git push origin main"
  "cd src && git push"
  "git  push --force"
  $'git \\\n  push origin main'
  $'cd src\ngit push'
  # 실제 앱 실행
  "pnpm start"
  "pnpm run start"
  "pnpm dev"
  "pnpm -w start"
  "npm start"
  "npm run start"
  "yarn start"
  "electron ."
  "npx electron ."
  "pnpm exec electron ."
  "./node_modules/.bin/electron ."
  "pnpm run build && electron ."
  "DEBUG=1 electron ."
  "electron-vite dev"
  "npx electron-vite preview"
  # 실제 앱 데이터
  "ls ~/Library/Application\\ Support/CodeMoru"
  "sqlite3 \"\$HOME/Library/Application Support/CodeMoru/codemoru.db\" .tables"
  "rm -rf ~/Library/Application\\ Support/codemoru"
  # 키체인
  "security find-generic-password -s CodeMoru -w"
  "/usr/bin/security dump-keychain"
  "cd /tmp && security delete-generic-password -s CodeMoru"
  # 제공사 CLI 직접 실행
  "claude -p hello"
  "codex exec hello"
  "npx claude -p hello"
  "codex app-server"
  "/opt/homebrew/bin/claude -p hi"
  "pnpm test && claude -p hi"
  # 유료 연결 환경 변수
  "ANTHROPIC_API_KEY=x pnpm test"
  "export OPENAI_API_KEY=x"
  "env ANTHROPIC_BASE_URL=http://localhost pnpm test"
  # 공급망 정책 우회
  "pnpm install --config.minimum-release-age=0"
  "npm install --ignore-scripts=false"
  "pnpm install --registry https://registry.example.com"
  "pnpm config set minimum-release-age 0"
  $'pnpm install \\\n  --ignore-scripts=false'
  "npm_config_minimum_release_age=0 pnpm install"
  "NPM_CONFIG_IGNORE_SCRIPTS=false pnpm install"
  "export NPM_CONFIG_REGISTRY=https://registry.example.com"
  "pnpm add foo --@scope:registry=https://registry.example.com"
  # 보호 파일 쓰기
  "echo x > .npmrc"
  "echo x | tee .npmrc"
  "sed -i '' 's/a/b/' .npmrc"
  "cp /tmp/x .npmrc"
  "mv /tmp/x ~/.npmrc"
  "echo x > .env"
  "echo x >> .env.local"
  "cp .env.example .env"
  "sed -i '' 's/a/b/' .env.production"
  "echo x > \"\$PWD/.env\""
  "cp /tmp/x tests/fixtures/repo.bundle"
  "git bundle create tests/fixtures/repo.bundle --all"
)

allowed_commands=(
  "pnpm test"
  "pnpm run typecheck"
  "pnpm run build"
  "pnpm test:workspace"
  "pnpm run test:workspace"
  "pnpm exec vitest run tests/access.test.ts"
  "pnpm exec electron-vite build"
  "pnpm install --frozen-lockfile"
  "pnpm add -D electron"
  "pnpm why electron"
  "node tests/workspace.smoke.mjs"
  "git status"
  "git log --oneline"
  "git commit -m \"fix: 버튼 push 영역 수정\""
  "git commit -m \"docs: security 점검과 claude 연결 안내\""
  "git commit -F /tmp/commit-msg.txt"
  "git diff -- src/features/providers/claude.ts"
  "grep -rn claude src/features/providers"
  "grep -rn \"ANTHROPIC_API_KEY=\" src"
  "echo \$OPENAI_API_KEY"
  "ls src/features/providers/codex.ts"
  "claude --version"
  "codex --version"
  "codex --help"
  "cat .npmrc"
  "cat .env.example"
  "echo x > .env.example"
  "echo x > .npmrc.example"
  "cp .npmrc /tmp/npmrc.bak"
  "git clone -q tests/fixtures/repo.bundle /tmp/loopbox"
  "git bundle verify tests/fixtures/repo.bundle"
  "ls ~/Library/Application\\ Support"
  $'git status\npnpm test'
  "pnpm test; echo \"note: exclude-newer policy\""
)

for c in "${blocked_commands[@]}"; do check guard-bash.sh 2 "$(bash_input "$c")"; done
for c in "${allowed_commands[@]}"; do check guard-bash.sh 0 "$(bash_input "$c")"; done

check guard-files.sh 2 "$(file_input Write /tmp/project/.npmrc)"
check guard-files.sh 2 "$(file_input Write /tmp/project/.env)"
check guard-files.sh 2 "$(file_input Edit .env.local)"
check guard-files.sh 2 "$(file_input Write tests/fixtures/repo.bundle)"
check guard-files.sh 2 "$(file_input Write "/Users/someone/Library/Application Support/CodeMoru/codemoru.db")"
check guard-files.sh 0 "$(file_input Write src/main/index.ts)"
check guard-files.sh 0 "$(file_input Edit .env.example)"
check guard-files.sh 0 "$(file_input Edit .npmrc.example)"
check guard-files.sh 0 "$(file_input Write tests/fixtures/readme.md)"
check guard-files.sh 0 "$(file_input Edit src/features/billing/env.ts)"

check guard-bash.sh 0 'not json'
check guard-bash.sh 0 '{"tool_input":{}}'
check guard-files.sh 0 '{"tool_input":{}}'

check_without_jq() {
  local hook=$1
  printf '%s' "$(bash_input "git status")" | PATH=/nonexistent /bin/bash "$HOOK_DIR/$hook" >/dev/null 2>&1
  local actual=$?
  if [ "$actual" -eq 1 ]; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL [$hook without jq] expected=1 actual=$actual"
  fi
}
check_without_jq guard-bash.sh
check_without_jq guard-files.sh

echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
