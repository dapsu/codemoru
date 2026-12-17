import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'

// 자동 검사는 실계정과 유료 호출을 쓰지 않는다. 개발자 셸에 키나 로그인 정보가 있어도 테스트에는 넘기지 않는다.
export const paidEnvironment = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'CODEX_HOME',
  'CLAUDE_CONFIG_DIR'
]
for (const name of paidEnvironment) delete process.env[name]

const home = mkdtempSync(join(tmpdir(), 'Loopbox 홈 '))
writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Loopbox Test\n\temail = test@loopbox.invalid\n')
process.env.HOME = home
afterAll(() => rmSync(home, { recursive: true, force: true }))
