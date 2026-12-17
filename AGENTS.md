# CodeMoru

CodeMoru는 여러 Git 워크트리와 AI 세션을 관리하는 개인용 macOS 앱이다.

## 작업 기준

- Git 저장소를 Project로 등록하고 업무 주제별로 Space를 만든다. Group으로 묶거나 워크트리를 연결하는 것은 선택 사항이다.
- Space 안에서 요구사항 분석, 설계, 구현, 리뷰를 원하는 순서로 반복할 수 있다. 여러 AI 세션에서 선택한 산출물과 결정 사항을 공유한다.
- 예시와 테스트에는 가상의 Loopbox 프로젝트를 사용한다. 실제 저장소 경로, 계정 정보, 대화 기록, 키를 포함하지 않는다.

## 문서

- 저장소 루트의 `.docs/`는 Git에서 제외하는 로컬 작업 폴더다. 공유할 사용자 문서는 `docs/`에 둔다.
- 로컬 문서가 있으면 `.docs/design.md`에서 기능 범위를, `.docs/implementation-plan.md`에서 작업 순서와 검증 기준을 확인한다.
- `.docs/prototype.html`은 화면과 상호작용 참고용이다. 데모용 가짜 응답이나 브라우저 저장소를 실제 앱의 구현으로 간주하지 않는다.
- 새 클론이나 워크트리에 로컬 문서가 없으면 현재 요청, 이 지침, 저장소의 코드와 테스트를 기준으로 작업한다.

## 구조와 경계

- Electron 메인 프로세스에서 Git, SQLite, AI 연결을 관리한다. Vue 렌더러에는 업무별로 허용한 preload 인터페이스만 노출한다.
- TypeScript로 기능별 모듈을 구성한다. 프로세스 사이의 직렬화 가능한 타입은 `src/shared/contracts.ts`에 둔다.
- 한 워크트리에는 한 번에 하나의 쓰기 작업만 허용한다. 연결 해제, 보관, 파일 삭제를 분리한다.
- 구독 연결 실패 시 유료 API로 자동 전환하지 않는다. 실행 권한과 에이전트 위임 범위는 실행별로 확인한다.

## 절대 제약

Claude Code 세션에서는 `.claude/hooks/`의 가드가 아래 항목을 차단한다. 다른 도구에서도 같은 규칙을 지킨다.

- `git push` 금지. 스테이징과 커밋은 사용자가 명시적으로 요청한 범위에서만 한다.
- 앱을 직접 띄우지 않는다(`pnpm start`, `electron .`, `electron-vite dev`). 화면 확인은 임시 프로필을 쓰는 `pnpm test:workspace`로 하거나 사용자에게 요청한다.
- 실제 앱 데이터 폴더(`~/Library/Application Support/CodeMoru`)와 키체인(`security`)을 건드리지 않는다.
- `claude`, `codex` CLI를 직접 실행하지 않는다(`--version`, `--help` 제외). 유료 연결 환경 변수(`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` 등)를 설정하지 않는다.
- `.env`, `.env.*`, `.npmrc`, `tests/fixtures/repo.bundle`을 수정하지 않는다. 패키지 설치 정책(최소 출시 기간, 스크립트 차단, 레지스트리)을 우회하지 않고, 설치가 막히면 사용자에게 알리고 멈춘다.
- 가드 오탐으로 커밋이 막히면 메시지를 파일로 쓰고 `git commit -F <파일>`로 커밋한다.

## 루프

정해진 과제를 사람 없이 반복하는 실행은 `.claude/loops/`의 스크립트로만 한다. 과제는 `.claude/loops/<과제>/`에 `PROMPT.md`, `task.env`, `verify.sh`를 두고 기준 브랜치에 커밋한다.

- `setup-worktree.sh <과제> [기준 브랜치]`가 별도 워크트리와 `loop/<과제>` 브랜치를 만들고 기준선을 잰다. `run-loop.sh <워크트리> <과제>`가 반복을 돌리고 완료·막힘·진전 없음·횟수 도달에서 멈춘다.
- 루프는 사용자가 터미널에서 직접 실행한다. 에이전트 세션에서 띄우지 않는다. 사용자의 실행은 그 워크트리의 `loop/<과제>` 브랜치에 한한 커밋 승인이다. push와 머지는 포함하지 않는다.
- 루프는 구독 로그인으로만 돈다. `run-loop.sh`가 유료 연결 환경 변수를 제거하고 반복당 예산 상한을 건다.
- 워크트리에는 `.docs/`가 없다. 과제의 `PROMPT.md`가 필요한 맥락을 모두 담는다.

## 검증

패키지 스크립트가 생긴 후 pnpm을 사용한다. 먼저 해당 작업의 테스트를 실행하고 단계 종료 전에 다음 검사를 수행한다.

```sh
pnpm run typecheck
pnpm test
pnpm run build
```

가드를 고쳤으면 `.claude/hooks/guard.test.sh`를, 루프 스크립트를 고쳤으면 `.claude/loops/tests/run-loop.test.sh`를 실행한다.

자동 검사는 임시 저장소와 가짜 제공사를 사용한다. `tests/setup.ts`가 테스트마다 유료 연결 환경 변수를 지우고 `HOME`을 임시 폴더로 바꾼다. 모의 검증, 실계정 검증, 미실행 항목을 구분해 기록한다.
