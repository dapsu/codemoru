import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { paidEnvironment } from './setup'

test('tests run outside the real home and without paid credentials', () => {
  expect(process.env.HOME!.startsWith(tmpdir())).toBe(true)
  for (const name of paidEnvironment) expect(process.env[name]).toBeUndefined()
  expect(execFileSync('git', ['config', '--global', 'user.name'], { encoding: 'utf8' }).trim()).toBe('Loopbox Test')
})
