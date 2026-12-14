import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'

export function tempDir() {
  const path = mkdtempSync(join(tmpdir(), 'Loopbox 테스트 '))
  onTestFinished(() => rmSync(path, { recursive: true, force: true }))
  return path
}

export function loopbox() {
  const root = join(tempDir(), '음악 라이브러리')
  execFileSync('git', ['clone', '-q', '-b', 'main', 'tests/fixtures/repo.bundle', root])
  return realpathSync(root)
}
