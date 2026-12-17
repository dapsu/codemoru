import { expect, test } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { tempDir } from './temp'
import { sessions } from '../src/features/sessions/events'
import { proposals, prepareRun } from '../src/features/runs/proposal'
import { billing } from '../src/features/billing/connection'
import { skillCatalog } from '../src/features/agents/skills'
test('analysisThenDesign', async () => {
  const store = openStore('demo', tempDir())
  const service = proposals(store, skillCatalog(store, billing(store).info))
  const p = await service.propose({
    spaceId: 'filter',
    choice: 'auto',
    text: '검색 오류 원인을 분석하고 개선안을 설계해 줘',
    provider: 'claude',
    model: 'Loopbox',
    route: 'demo',
    refs: []
  })
  expect(p.intent.stages).toEqual(['analysis', 'design'])
  const designer = p.plan.steps.find((s) => s.role === 'designer')!,
    analyst = p.plan.steps.find((s) => s.role === 'analyst')!
  expect(p.issues).toEqual([])
  expect(analyst.depends).toEqual(['1'])
  expect(designer.depends).toContain(analyst.id)
  expect(p.plan.steps[0].skill).toContain('systematic-debugging')
  expect(p.plan.steps.every((s) => s.provider === 'claude')).toBe(true)
  expect(p.eligible).not.toContain(analyst.id)
  for (const ids of [[], p.eligible.slice(0, 1), p.eligible]) {
    const plan = prepareRun(p, ids)
    expect(plan.steps.filter((s) => s.mode === 'delegated')).toHaveLength(ids.length)
  }
  expect(() => prepareRun(p, [analyst.id])).toThrow()
  expect(sessions(store).restore('filter')).toHaveLength(0)
  const updated = service.revise(p.id, p.revision, p.plan)
  expect(() => service.get(p.id, p.revision)).toThrow()
  service.cancel(updated.id, updated.revision)
  expect(() => service.get(updated.id, updated.revision)).toThrow()
  expect(sessions(store).restore('filter')).toHaveLength(0)
  store.close()
})
