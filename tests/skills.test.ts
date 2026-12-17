import { test, expect, vi } from 'vitest'
import { join } from 'node:path'
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs'
import { tempDir } from './temp'
import { openStore } from '../src/main/storage/open'
import { skillCatalog } from '../src/features/agents/skills'
import { billing } from '../src/features/billing/connection'
test('discoveryIsNotExecution', async () => {
  const db = openStore('live', tempDir()),
    cost = billing(db)
  const calls = vi.spyOn(globalThis, 'fetch')
  cost.report('codex', true, {
    models: [{ value: 'a', displayName: 'A' }],
    skills: ['brainstorming'],
    note: ''
  })
  const catalog = skillCatalog(db, cost.info)
  const read = () => catalog.listSkills('codex', 'subscription', 'a')
  const options = await read()
  expect(options.filter((s) => s.source === 'Superpowers')).toHaveLength(6)
  expect(options.find((s) => s.key === 'local:1:brainstorming')?.method).toBe('builtin')
  expect(options.find((s) => s.key === 'superpowers:brainstorming')?.method).toBe('blocked')
  const root = tempDir()
  mkdirSync(join(root, '.codex-plugin'))
  writeFileSync(
    join(root, '.codex-plugin/plugin.json'),
    JSON.stringify({ name: 'superpowers', version: '1.0.0' })
  )
  const folder = join(root, 'skills/brainstorming')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'SKILL.md')
  const body = '---\nname: brainstorming\nallowed-tools: []\n---\nLoopbox 질문'
  writeFileSync(file, body)
  symlinkSync(tempDir(), join(root, 'skills/writing-plans'))
  catalog.connect(root)
  const external = (await read()).find((s) => s.source === 'Superpowers' && s.name === 'brainstorming')!
  expect(external.method).toBe('instructions')
  expect(JSON.stringify(external)).not.toContain('Loopbox 질문')
  expect(JSON.stringify(external)).not.toContain(root)
  expect(
    (await catalog.listSkills('codex', 'subscription', 'unknown')).find((s) => s.key === external.key)?.method
  ).toBe('blocked')
  expect((await read()).find((s) => s.name === 'writing-plans' && s.source === 'Superpowers')?.method).toBe(
    'blocked'
  )
  for (const instruction of [
    'Run bash scripts/check',
    '다른 에이전트에 위임하세요',
    'git add .',
    'Read [helper](../helper.txt)'
  ]) {
    writeFileSync(file, body + ' ' + instruction)
    expect((await read()).find((s) => s.source === 'Superpowers' && s.name === 'brainstorming')?.method).toBe(
      'blocked'
    )
  }
  writeFileSync(file, body + ' changed')
  expect((await read()).some((s) => s.key === external.key)).toBe(false)
  writeFileSync(file, body.replace('[]', '[Bash]'))
  expect((await read()).find((s) => s.source === 'Superpowers' && s.name === 'brainstorming')?.method).toBe(
    'blocked'
  )
  expect(calls).not.toHaveBeenCalled()
  calls.mockRestore()
  db.close()
})
