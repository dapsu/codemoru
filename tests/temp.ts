import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'

export function tempDir() {
  const path = mkdtempSync(join(tmpdir(), 'Loopbox 테스트 '))
  onTestFinished(() => rmSync(path, { recursive: true, force: true }))
  return path
}
