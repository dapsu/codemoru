# 미션

CodeMoru의 ESLint 문제를 0으로 만든다(`eslint . --max-warnings 0`, 경고 포함).

시작 시점 61건(16개 파일): no-unsafe-member-access 23, no-unsafe-assignment 19, no-unsafe-argument 9, no-unsafe-return 2, no-empty-object-type 2, no-unsafe-call 1, unbound-method 1, no-unnecessary-type-assertion 1, no-floating-promises 1, no-base-to-string 1, require-yield 1. 60건이 `src/`에 있고 1건이 `tests/handoff.test.ts`에 있다.

CodeMoru는 Electron 앱이다. `src/main`은 메인 프로세스, `src/renderer`는 Vue 렌더러, `src/features/<기능>`은 기능별 모듈, `src/shared/contracts.ts`는 프로세스 사이를 오가는 직렬화 가능한 타입이다.

# 규칙

- 반복 시작 시 이 파일의 "진행 상황"을 먼저 읽는다. 너는 이전 반복을 기억하지 못한다. 기억은 이 파일에만 있다.
- 그다음 `git status`로 이전 반복이 커밋하지 않고 남긴 변경이 있는지 본다. 있으면 `git diff`로 확인해 마무리해서 커밋하거나 Edit로 되돌린 뒤 진행 상황에 기록한다.
- 한 반복에 진행 상황 표의 한 줄만 처리한다.
- 동작을 바꾸지 않는다. 타입만 정확하게 만든다. 실행되는 값, 분기, 호출 순서, 예외가 던져지는 시점이 그대로여야 한다.
  - `no-unsafe-*`는 `any`가 흘러들어온 곳이다. `JSON.parse` 결과나 외부 프로세스의 메시지는 `unknown`으로 받고, 이미 코드가 하던 검사를 그대로 둔 채 타입을 좁히거나 그 자리에서 쓰는 모양을 인터페이스로 선언한다. 검사를 새로 추가해 통과하던 입력을 거부하게 만들지 않는다.
  - `src/shared/contracts.ts`의 타입은 모양을 바꾸지 않는다. 필드를 더하거나 빼거나 이름을 바꾸지 않는다.
  - `no-floating-promises`는 `void`를 붙여 의도를 드러낸다. `await`를 추가하면 실행 순서가 바뀐다.
- 테스트 파일은 린트 때문에만 고칠 수 있고, `describe`·`it`·`test`·`expect`를 지우거나 줄이거나 단언을 약하게 바꾸지 않는다.
- `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `as any`를 쓰지 않는다. 타입 오류는 타입을 명시해서 해결한다.
- 파일은 `src/`와 `tests/` 아래의 `.ts`·`.vue`, 이 파일(`.loop/PROMPT.md`), `.loop/commit-msg.txt`만 고칠 수 있다. `tests/fixtures/`, `.sql`, 설정 파일(`eslint.config.mjs`, `tsconfig.json`, `package.json` 등)은 고칠 수 없다. 규칙을 끄는 것은 해결이 아니다.
- 셸은 아래 명령만 쓴다. 다른 명령(`pnpm`, `npx`, `cd` 등)은 거부된다. 모든 명령은 레포 루트에서 실행한다. `tools.sh`의 인자는 `src` 또는 `tests` 아래 경로만 받고 옵션(`-`로 시작)은 거부한다.
  - `.claude/loops/lint-zero/tools.sh lint [경로...]` — 린트 판정(수정 안 함)
  - `.claude/loops/lint-zero/tools.sh typecheck`
  - `.claude/loops/lint-zero/tools.sh test [경로...]`
  - `.claude/loops/lint-zero/tools.sh precommit` — 커밋 전 검사(가드 + 타입 + 테스트 전부 통과 + 테스트 수 일치)
  - `.claude/loops/lint-zero/verify.sh` — 전체 검증(린트 0 포함)
  - `git add`, `git commit`, `git diff`, `git status`, `git log`, `git show`
- `tools.sh precommit`이 통과할 때만 커밋한다. 린트가 남아 있어도 커밋할 수 있다. 통과시키지 못하면 이번 반복의 변경을 Edit로 되돌리고, 진행 상황에 실패로 기록하고 시도 횟수를 올린다.
- 커밋 메시지는 `.loop/commit-msg.txt`에 Write로 쓰고 `git add src tests && git commit -F .loop/commit-msg.txt`로 커밋한다(`-m`은 쓰지 않는다. 메시지 속 단어가 가드에 오탐된다). 형식: `refactor: <무엇을 고쳤는지>`
- 커밋한 뒤 이 파일의 진행 상황 표와 반복 기록, "마지막 LINT_REMAINING"을 갱신한다.
- push하지 않는다. 앱을 띄우지 않는다.

# 진행 상황

마지막 LINT_REMAINING: 61

| 항목 | 건수 | 상태 | 시도 횟수 | 메모 |
|---|---|---|---|---|
| `src/features/providers/claudeTransport.ts` | 19 | 대기 | 0 | |
| `src/features/providers/codexTransport.ts` | 13 | 대기 | 0 | |
| `src/features/agents/skills.ts` 6, `src/features/agents/library.ts` 3, `src/features/agents/intent.ts` 1 | 10 | 대기 | 0 | |
| `src/features/sessions/events.ts` 4, `src/features/runs/scheduler.ts` 2, `src/features/providers/codex.ts` 1 | 7 | 대기 | 0 | |
| `src/features/projects/catalog.ts` 2, `src/features/artifacts/versions.ts` 2, `src/features/artifacts/markdown.ts` 2 | 6 | 대기 | 0 | |
| `src/shared/contracts.ts` 2, `src/renderer/studio.ts` 1, `src/renderer/main.ts` 1, `src/renderer/App.vue` 1, `tests/handoff.test.ts` 1 | 6 | 대기 | 0 | |

반복 기록(한 반복에 한 줄 추가):

# 종료 신호

- 전부 끝나고 `verify.sh`가 통과하고 커밋하지 않은 변경이 없으면 응답의 마지막 줄에 정확히: `DONE`
- 같은 항목이 2회 실패했거나 판단할 수 없으면 응답의 마지막 줄에 정확히: `BLOCKED: <이유>`
- 그 외에는 이번 반복에서 한 일을 짧게 요약하고 끝낸다.
