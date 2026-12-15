import { expect, test, vi } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { loopbox, tempDir } from './temp'
import { scheduler } from '../src/features/runs/scheduler'
import { sessions } from '../src/features/sessions/events'
import { versions } from '../src/features/artifacts/versions'
import { catalog } from '../src/features/projects/catalog'
import { provision } from '../src/features/worktrees/provision'
import { recommend } from '../src/features/agents/recommend'
import type { RunPlan, RunStep } from '../src/shared/contracts'

function step(id: string): RunStep {
  return {
    ...recommend('implementation', false, [])[0],
    id,
    mode: 'single',
    depends: [],
    text: '필터 구현',
    route: 'demo'
  }
}
function plan(...steps: RunStep[]): RunPlan {
  return { spaceId: 'filter', stage: 'implementation', refs: [], decisions: [], steps, guidance: [] }
}
test('lateResultIsHistorical', async () => {
  const store = openStore('live', tempDir())
  const root = loopbox(),
    projectId = await catalog(store).registerProject(root)
  const spaceId = await provision(store).createSpace({ mode: 'attach', projectId, path: root, topic: '필터' })
  let writers = 0,
    maxWriters = 0
  const oldResult = '이전 결과'
  let resolve!: (s: string) => void
  const gate = {
    promise: new Promise<string>((done) => {
      resolve = done
    }),
    resolve
  }
  const s = scheduler(store, {
    canWrite: true,
    execute: async ({ revision, step }) => {
      writers++
      maxWriters = Math.max(maxWriters, writers)
      try {
        return revision === 1 && step.id === 'a' ? await gate.promise : '최신 결과'
      } finally {
        writers--
      }
    }
  })
  const work = (id: string): RunStep => ({
    ...step(id),
    permission: 'write',
    mode: 'delegated',
    route: 'subscription'
  })
  const id = await s.startRun({ ...plan(work('a'), work('b')), spaceId })
  await vi.waitFor(() => expect(writers).toBe(1))
  const taskId = s.get(id).tasks[0].id
  expect(s.redirect(taskId, '새 지시')).toBe(2)
  gate.resolve(oldResult)
  await s.idle()
  const { tasks, summary, leadId } = s.get(id)
  const current = tasks[0]
  expect(current.revision).toBe(2)
  expect(summary).not.toContain(oldResult)
  expect(summary).toContain('최신 결과')
  expect(maxWriters).toBe(1)
  expect(current.history[0].result).toBe(oldResult)
  expect(
    JSON.stringify(
      sessions(store)
        .restore(spaceId)
        .find((r) => r.id === leadId)?.events
    )
  ).not.toContain(oldResult)
  expect(store.db.prepare('SELECT * FROM leases').all()).toHaveLength(0)
  store.close()
})
test('rejects cycles, conflicting guidance, implicit delegation and unguarded writes before sessions', async () => {
  const store = openStore('demo', tempDir())
  const s = scheduler(store, { execute: async () => '' })
  await expect(
    s.startRun(plan({ ...step('a'), depends: ['b'] }, { ...step('b'), depends: ['a'] }))
  ).rejects.toThrow('cycle')
  await expect(
    s.startRun({
      ...plan(step('a')),
      guidance: [
        { scope: 'personal', text: 'language=ko' },
        { scope: 'project', text: 'language=en' }
      ]
    })
  ).rejects.toThrow('conflict')
  await expect(s.startRun(plan({ ...step('a'), mode: undefined as never }))).rejects.toThrow()
  await expect(s.startRun(plan({ ...step('a'), permission: 'write' }))).rejects.toThrow()
  await expect(
    s.startRun(plan({ ...step('a'), skill: 'superpowers:subagent-driven-development' }))
  ).rejects.toThrow()
  expect(sessions(store).restore('filter')).toHaveLength(0)
  store.close()
})
test('delegated independent reads overlap, consumers wait and receive fixed versions', async () => {
  const root = tempDir(),
    store = openStore('demo', root),
    docs = versions(store)
  const doc = docs.createDocument('stats', '참조 원문', { kind: 'decision' })
  const version = docs.latest(doc)
  const log: string[] = []
  let reads = 0,
    peak = 0
  const s = scheduler(store, {
    execute: async ({ step, text, allowDelegation }) => {
      expect(allowDelegation).toBe(false)
      log.push(text)
      peak = Math.max(peak, ++reads)
      await new Promise((resolve) => setTimeout(resolve, 10))
      reads--
      return step.id + ' 결과'
    }
  })
  const read = (id: string): RunStep => ({ ...step(id), mode: 'delegated', permission: 'references' })
  const id = await s.startRun({
    ...plan(read('a'), read('b'), { ...step('c'), depends: ['a', 'b'] }),
    decisions: [version.id]
  })
  docs.revise(doc, '변경된 결정')
  await s.idle()
  expect(peak).toBe(2)
  expect(log[0]).toContain('참조 원문')
  expect(log[2]).toContain('b 결과')
  expect(log[2]).not.toContain('참조 원문')
  expect(
    sessions(store)
      .restore('filter')
      .map((s) => s.role)
  ).toEqual(['lead', 'child', 'child'])
  store.close()
  const reopened = openStore('demo', root)
  const next = scheduler(reopened, {
    execute: async () => {
      throw Error('no replay')
    }
  })
  expect(next.get(id).summary).toContain('c 결과')
  expect(next.get(id).tasks[0].role.instructions).toBeTruthy()
  reopened.close()
})
test('single uses one session, persists interruption without retry', async () => {
  const root = tempDir(),
    store = openStore('demo', root)
  let resolve!: (s: string) => void
  const gate = {
    promise: new Promise<string>((done) => {
      resolve = done
    }),
    resolve
  }
  const s = scheduler(store, { execute: async () => gate.promise })
  const id = await s.startRun(plan(step('a'), step('b')))
  expect(sessions(store).restore('filter')).toHaveLength(1)
  s.close()
  gate.resolve('늦은 응답')
  await s.idle()
  store.close()
  const reopened = openStore('demo', root)
  const next = scheduler(reopened, {
    execute: async () => {
      throw Error('no replay')
    }
  })
  expect(next.get(id).tasks[0].status).toBe('interrupted')
  expect(next.get(id).summary).toBe('')
  reopened.close()
})
import { controller } from '../src/features/sessions/controller'
import { frame } from '../src/features/providers/adapter'
import { fake } from '../src/features/sessions/fake'

test('live adapter receives a conversation only, with no API fallback or borrowed thread', async () => {
  const store = openStore('live', tempDir())
  const projectId = await catalog(store).registerProject(loopbox())
  const spaceId = await provision(store).createSpace({ mode: 'none', projectId, topic: '필터' })
  const routes: string[] = []
  const api = controller(
    store,
    () => {},
    (provider, route) => {
      routes.push(route)
      return {
        ...fake(provider),
        async *start(input) {
          expect(input.permissions).toBe('conversation')
          expect(input.session.thread).toBeNull()
          yield frame('delta', 'Loopbox')
          yield frame('completed', '')
        }
      }
    }
  )
  const input = { ...plan({ ...step('a'), route: 'subscription' }), spaceId }
  await expect(api.runs.startRun(input)).rejects.toThrow()
  await api.request({ mode: 'live', spaceId, kind: 'probe', provider: 'codex', route: 'subscription' })
  const id = await api.runs.startRun(input)
  await api.runs.idle()
  expect(api.runs.get(id).summary).toContain('Loopbox')
  expect(routes).toEqual(['subscription', 'subscription'])
  await expect(api.runs.startRun({ ...input, steps: [{ ...step('a'), route: 'api' }] })).rejects.toThrow()
  api.close()
  store.close()
})
test('redirect keeps chat drafts and refuses a session busy with a separate turn', async () => {
  const store = openStore('demo', tempDir())
  const s = scheduler(store, { execute: async () => '완료' })
  const id = await s.startRun(plan({ ...step('a'), mode: 'delegated' }))
  await s.idle()
  const { tasks, leadId } = s.get(id)
  const repo = sessions(store)
  repo.draft(leadId, '대표 초안', 'Loopbox')
  repo.draft(tasks[0].sessionId, '개별 초안', 'Loopbox')
  s.redirect(tasks[0].id, '다시 확인')
  await s.idle()
  expect(repo.get(leadId).draft).toBe('대표 초안')
  expect(repo.get(tasks[0].sessionId).draft).toBe('개별 초안')
  repo.begin(leadId, '별도 대화', 'demo')
  expect(() => s.redirect(tasks[0].id, '겹치는 요청')).toThrow('busy')
  expect(tasks[0].revision).toBe(2)
  store.close()
})
test('a run that exceeds the message limit cannot leave orphan sessions', async () => {
  const store = openStore('demo', tempDir())
  const docs = versions(store)
  const id = docs.latest(docs.createDocument('filter', 'a'.repeat(64000))).id
  const s = scheduler(store, { execute: async () => '완료' })
  await expect(
    s.startRun({ ...plan({ ...step('a'), permission: 'references' }), refs: [id] })
  ).rejects.toThrow('length')
  expect(sessions(store).snapshot('filter').sessions).toHaveLength(0)
  store.close()
})
test('background work is visible from another space until the last step settles', async () => {
  const store = openStore('demo', tempDir())
  const app = controller(store, () => {})
  const id = await app.runs.startRun(plan(step('a')))
  const background = () => app.request({ kind: 'list', spaceId: 'stats', mode: 'demo' })
  const during = await background()
  expect(during.activeSpaces).toEqual(['filter'])
  app.runs.cancel(id)
  await app.runs.idle()
  const after = await background()
  expect(after.activeSpaces).toEqual([])
  expect(after.runRevision).toBeGreaterThan(during.runRevision)
  app.close()
  store.close()
})
