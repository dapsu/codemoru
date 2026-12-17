import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fake } from '../src/features/sessions/fake'
import { frame } from '../src/features/providers/adapter'
import { versions } from '../src/features/artifacts/versions'
import { test, expect, vi } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { tempDir } from './temp'
import { controller } from '../src/features/sessions/controller'
import { sessions } from '../src/features/sessions/events'
import { invokeNative, applySkill } from '../src/features/runs/skillExecution'
const input = {
  spaceId: 'filter',
  choice: 'review',
  text: '필터 리뷰',
  provider: 'codex',
  model: 'Loopbox',
  route: 'demo',
  refs: []
} as const
test('confirmedOnce', async () => {
  const dir = tempDir(),
    store = openStore('demo', dir)
  const sourceId = sessions(store).create('filter', 'codex', 'Loopbox').id
  const scope = { spaceId: 'filter', sourceId }
  const live = vi.fn()
  const app = controller(store, () => {}, live)
  const p = await app.suggestions.propose({ ...input, refs: [], sourceId })
  const stale = await app.suggestions.propose({ ...input, refs: [] })
  const confirm = () => app.confirmRun(p.id, p.revision, scope)
  const ids = await Promise.all([confirm(), confirm()])
  await app.runs.idle()
  const run = app.runs.get(ids[0])
  expect(run.plan.sourceTurnId).toBeNull()
  expect(run.tasks.every((t) => t.status === 'completed' && t.evidence?.includes('내장'))).toBe(true)
  expect(sessions(store).snapshot('filter').selected).toBe(sourceId)
  expect(sessions(store).restore('filter')).toHaveLength(2)
  expect(live).not.toHaveBeenCalled()
  app.close()
  store.close()
  const again = openStore('demo', dir),
    next = controller(again, () => {})
  ids.push(await next.confirmRun(p.id, p.revision, scope))
  expect(new Set(ids).size).toBe(1)
  await expect(next.confirmRun(p.id, 2, scope)).rejects.toThrow()
  await expect(next.confirmRun(stale.id, 1, { spaceId: 'filter' })).rejects.toThrow()
  next.close()
  again.close()
})
test('changed installation and missing consent block before any session or send', async () => {
  const db = openStore('demo', tempDir()),
    app = controller(db, () => {})
  const p = await app.suggestions.propose({ ...input, refs: [] })
  const s = p.plan.steps[0]
  const skill = (await app.catalog.listSkills(s.provider, s.route, s.model)).find(
    (o) => o.method === 'instructions'
  )!
  s.skill = skill.key
  const revised = app.suggestions.revise(p.id, 1, p.plan)
  const scope = { spaceId: 'filter' }
  await expect(app.confirmRun(p.id, 1, scope)).rejects.toThrow()
  await expect(app.confirmRun(p.id, 2, scope)).rejects.toThrow()
  const applied = await applySkill(app.catalog, s, skill)
  expect(applied.body).toContain('모의 절차')
  const spy = vi.spyOn(app.catalog, 'resolve').mockImplementation(() => {
    throw new Error('skillChanged')
  })
  await expect(app.confirmRun(revised.id, 2, { ...scope, external: true })).rejects.toThrow()
  expect(sessions(db).restore('filter')).toHaveLength(0)
  spy.mockRestore()
  const id = await app.confirmRun(p.id, 2, { ...scope, external: true })
  await app.runs.idle()
  expect(app.runs.get(id).tasks[0].evidence).toContain('원본')
  expect(JSON.stringify([app.runs.get(id), sessions(db).restore('filter')])).not.toContain('모의 절차')
  app.close()
  db.close()
})
test('native needs a matching call and verified completion with no delegation', async () => {
  const abort = new AbortController()
  const request = {
    turnId: 'turn',
    digest: 'digest',
    name: 'verification-before-completion',
    signal: abort.signal
  }
  const proof = {
    turnId: 'turn',
    digest: 'digest',
    status: 'completed' as const,
    invocationId: 'call',
    text: 'Loopbox'
  }
  const call = vi.fn(async () => proof)
  expect(await invokeNative(call, request)).toEqual(proof)
  expect(call).toHaveBeenCalledWith(expect.objectContaining({ allowDelegation: false, tools: [] }))
  for (const evidence of [
    { ...proof, status: 'rejected' as const },
    { ...proof, invocationId: '' },
    { ...proof, turnId: 'wrong' }
  ])
    await expect(invokeNative(async () => evidence, request)).rejects.toThrow()
  abort.abort()
  await expect(invokeNative(call, request)).rejects.toThrow()
  expect(call).toHaveBeenCalledTimes(1)
})
test('draft edits revoke the old proposal even after undo, and references are session scoped', async () => {
  const db = openStore('demo', tempDir()),
    app = controller(db, () => {})
  const repo = sessions(db),
    sourceId = repo.create('filter', 'codex', 'Loopbox').id
  const request = { spaceId: 'filter', id: sourceId, mode: 'demo', model: 'Loopbox' } as const
  const draft = (text: string) => app.request({ ...request, kind: 'draft', text })
  await draft(input.text)
  const p = await app.suggestions.propose({ ...input, sourceId, refs: [] })
  await draft('다른 초안')
  await draft(input.text)
  await expect(app.confirmRun(p.id, 1, { sourceId, spaceId: 'filter' })).rejects.toThrow()
  await expect(
    app.request({ ...request, kind: 'send', route: 'demo', text: '검토', refs: ['unknown'] })
  ).rejects.toThrow()
  expect(repo.get(sourceId).draft).toBe(input.text)
  expect(repo.restore('filter')).toHaveLength(1)
  app.close()
  db.close()
})
test('delegation requires exact targets and expires with the proposal', async () => {
  const db = openStore('demo', tempDir()),
    app = controller(db, () => {})
  const p = await app.suggestions.propose({ ...input, refs: [] })
  p.plan.steps[0].mode = 'delegated'
  app.suggestions.revise(p.id, 1, p.plan)
  await expect(app.confirmRun(p.id, 2, { spaceId: 'filter' })).rejects.toThrow()
  await expect(app.confirmRun(p.id, 2, { spaceId: 'filter', delegated: ['2'] })).rejects.toThrow()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60 * 1000)
  try {
    await expect(app.confirmRun(p.id, 2, { spaceId: 'filter', delegated: ['1'] })).rejects.toThrow()
    expect(sessions(db).restore('filter')).toHaveLength(0)
  } finally {
    clock.mockRestore()
    app.close()
    db.close()
  }
})
test('live interface keeps installed instructions out of session events and refuses unverified native completion', async () => {
  const dir = tempDir(),
    db = openStore('live', dir)
  db.db.exec(
    "INSERT INTO projects(id,name) VALUES('p','Loopbox'); INSERT INTO spaces(id,projectId,topic) VALUES('filter','p','Loopbox')"
  )
  const folder = join(dir, 'skills', 'brainstorming')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'superpowers', version: '1.0.0' }))
  const body = '---\nname: brainstorming\nallowed-tools: []\n---\nLoopbox 지침'
  const file = join(folder, 'SKILL.md')
  writeFileSync(file, body)
  const sent: string[] = []
  let native = false,
    receipt = true,
    nestedCalls = 0,
    apiFallbackCalls = 0
  const app = controller(
    db,
    () => {},
    (provider, route) => {
      if (route === 'api') apiFallbackCalls++
      const adapter = fake(provider)
      return {
        ...adapter,
        capabilities: async () => ({ ...(await adapter.capabilities()), route, skills: ['brainstorming'] }),
        async *start(turn) {
          sent.push(turn.text)
          yield frame('delta', body)
          yield frame('completed', '')
        },
        native: {
          supports: () => native,
          invoke: async (turn, request) => {
            if (request.allowDelegation || request.tools.length || turn.permissions !== 'conversation')
              nestedCalls++
            sent.push(turn.text)
            return {
              status: 'completed',
              invocationId: receipt ? 'ok' : '',
              text: 'Loopbox',
              digest: request.digest,
              turnId: request.turnId
            }
          }
        }
      }
    }
  )
  const scope = { spaceId: 'filter', external: true }
  app.catalog.connect(dir)
  await app.request({
    kind: 'probe',
    mode: 'live',
    spaceId: 'filter',
    route: 'subscription',
    provider: 'codex'
  })
  async function setup() {
    const p = await app.suggestions.propose({ ...input, route: 'subscription', model: '', refs: [] })
    const s = p.plan.steps[0]
    s.skill = (await app.catalog.listSkills('codex', 'subscription', '')).find(
      (o) => o.source === 'Superpowers' && o.name === 'brainstorming'
    )!.key
    p.plan.steps = [s]
    return app.suggestions.revise(p.id, 1, p.plan)
  }
  const changed = await setup()
  writeFileSync(file, body + ' 변경')
  await expect(app.confirmRun(changed.id, 2, scope)).rejects.toThrow()
  expect(sent).toHaveLength(0)
  writeFileSync(file, body)
  for (const mode of ['instructions', 'native', 'missing']) {
    native = mode !== 'instructions'
    receipt = mode !== 'missing'
    const p = await setup()
    const id = await app.confirmRun(p.id, 2, scope)
    await app.runs.idle()
    expect(app.runs.get(id).tasks[0].status).toBe(receipt ? 'completed' : 'failed')
    expect(sent.at(-1)?.includes(body)).toBe(!native)
  }
  expect(sent).toHaveLength(3)
  expect(apiFallbackCalls).toBe(0)
  expect(nestedCalls).toBe(0)
  expect(JSON.stringify([app.runs.list('filter'), sessions(db).restore('filter')])).not.toContain(
    'Loopbox 지침'
  )
  app.close()
  db.close()
})
test('plain chat composes references only when sending and rechecks secrets and size', async () => {
  const db = openStore('demo', tempDir()),
    app = controller(db, () => {})
  const repo = sessions(db),
    id = repo.create('filter', 'codex', 'Loopbox').id
  const docs = versions(db)
  const ref = (body: string) => docs.latest(docs.createDocument('filter', body, { title: 'Loopbox' })).id
  const send = {
    kind: 'send',
    id,
    spaceId: 'filter',
    text: '추가 질문',
    mode: 'demo',
    route: 'demo',
    model: ''
  } as const
  for (const body of ['sk-' + '12345678901234', 'a'.repeat(64000)]) {
    await expect(app.request({ ...send, refs: [ref(body)] })).rejects.toThrow()
  }
  const refs = [ref('설계해 줘')]
  await app.request({ ...send, kind: 'draft', refs })
  expect(repo.get(id)).toMatchObject({ draft: '추가 질문', draftRefs: refs })
  await app.request({ ...send, refs })
  expect(repo.get(id)).toMatchObject({ draft: '', draftRefs: [] })
  expect(repo.restore('filter')[0].events[0].payload.text).toContain('설계해 줘')
  app.close()
  db.close()
})
