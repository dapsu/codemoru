import { expect, test, vi } from 'vitest'
import { controller } from '../src/features/sessions/controller'
import { sessions } from '../src/features/sessions/events'
import { openStore } from '../src/main/storage/open'
import { tempDir } from './temp'

const base = { mode: 'demo', spaceId: 'filter' } as const
test('separateSessions', async () => {
  const home = tempDir()
  const store = openStore('demo', home)
  const repo = sessions(store)
  const service = controller(store, () => {})
  const source = repo.create('filter', 'codex', 'Loopbox', 'free')
  const turnId = repo.begin(source.id, '공유할 내용', 'demo')
  repo.record({
    sessionId: source.id,
    turnId,
    eventId: 'private',
    seq: 1,
    kind: 'delta',
    payload: { text: '제외' }
  })
  repo.record({
    sessionId: source.id,
    turnId,
    eventId: 'approval',
    seq: 2,
    kind: 'approval',
    payload: { requestId: 'token', permitted: true }
  })
  const refs = [repo.restore('filter')[0].events[0].eventId]
  const request = {
    ...base,
    kind: 'handoff',
    route: 'demo',
    id: source.id,
    provider: 'claude',
    refs,
    notes: { summary: '장르', decision: '필터', version: 'v1' }
  } as const
  const result = await service.request(request)
  const target = result.sessions.find((s) => s.id === result.selected)!
  expect(target.id).not.toBe(source.id)
  expect(target).toMatchObject({
    route: null,
    thread: null,
    turnId: null,
    provider: 'claude',
    events: [],
    draft: '요약\n장르\n\n결정\n필터\n\n버전\nv1\n\n공유할 내용'
  })
  await expect(service.request({ ...request, refs: ['approval'] })).rejects.toThrow()
  await expect(service.request({ ...request, spaceId: 'login' })).rejects.toThrow()
  await expect(service.request({ ...request, provider: 'codex' })).rejects.toThrow()
  await expect(
    service.request({
      ...base,
      kind: 'create',
      role: 'child',
      parentId: target.id,
      title: 'test',
      provider: 'codex'
    })
  ).rejects.toThrow()
  await service.request({ ...base, kind: 'draft', id: target.id, model: 'Loopbox', text: '다음 메시지' })
  service.close()
  store.close()
  const next = openStore('demo', home)
  expect(sessions(next).snapshot('filter')).toMatchObject({
    selected: target.id,
    sessions: [{ status: 'interrupted' }, { draft: '다음 메시지', model: 'Loopbox' }]
  })
  next.close()
})
test('independent cancellation and one-use scoped approval', async () => {
  const store = openStore('demo', tempDir())
  const repo = sessions(store)
  const service = controller(store, () => {})
  const a = repo.create('filter', 'codex', '대표', 'lead')
  const b = repo.create('filter', 'claude', '개별', 'child', a.id)
  for (const { id } of [a, b])
    await service.request({ ...base, kind: 'send', id, text: '질문', route: 'demo', model: '' })
  await vi.waitFor(() => expect(repo.waiting()).toEqual({ filter: 2 }))
  const [one, two] = repo.restore('filter')
  const decision = {
    ...base,
    kind: 'decide',
    id: b.id,
    turnId: two.turnId!,
    requestId: two.events.at(-1)!.payload.requestId!,
    allow: true
  } as const
  await expect(
    service.request({ ...decision, requestId: one.events.at(-1)!.payload.requestId! })
  ).rejects.toThrow()
  await service.request({ ...base, kind: 'cancel', id: a.id, turnId: one.turnId! })
  await service.request(decision)
  await expect(service.request(decision)).rejects.toThrow()
  await vi.waitFor(() => expect(repo.get(b.id).status).toBe('completed'))
  expect(repo.get(a.id).status).toBe('cancelled')
  expect(repo.waiting()).toEqual({})
  service.close()
  store.close()
})

test('live handoff lists only other connected routes, rechecks availability and never sends', async () => {
  const store = openStore('live', tempDir())
  store.db.exec(
    "INSERT INTO projects(id,name) VALUES('loopbox','Loopbox'); INSERT INTO spaces(id,projectId,topic) VALUES('filter','loopbox','필터')"
  )
  const repo = sessions(store)
  const source = repo.create('filter', 'codex', 'Loopbox')
  let connected = false
  const sent = vi.fn()
  const service = controller(
    store,
    () => {},
    (provider, route) => ({
      async capabilities() {
        if (!connected) throw new Error('signed out')
        return {
          provider,
          route,
          models: [],
          skills: [],
          stream: true,
          cancel: true,
          resume: true,
          approval: false,
          note: 'Loopbox'
        }
      },
      async *start() {
        sent()
      },
      async decide() {},
      async resume() {},
      async cancel() {},
      close() {}
    })
  )
  const live = { spaceId: 'filter', mode: 'live' } as const
  const probe = { ...live, kind: 'probe', provider: 'claude', route: 'subscription' } as const
  const request = {
    ...live,
    kind: 'handoff',
    id: source.id,
    provider: 'claude',
    route: 'subscription',
    refs: [] as string[],
    notes: { summary: '전달 내용', decision: '', version: '' }
  } as const
  try {
    await expect(service.request(request)).rejects.toThrow()
    const failed = await service.request(probe)
    expect(failed.connections.claude).toMatchObject({ checked: true, subscriptionConnected: false })
    await expect(service.request(request)).rejects.toThrow()
    connected = true
    const success = await service.request(probe)
    expect(success.connections.claude.subscriptionConnected).toBe(true)
    await expect(service.request({ ...request, route: 'api' })).rejects.toThrow()
    await expect(service.request({ ...request, route: 'demo' })).rejects.toThrow()
    const next = await service.request(request)
    expect(next.sessions[1]).toMatchObject({
      provider: 'claude',
      route: 'subscription',
      draft: '요약\n전달 내용',
      events: []
    })
    connected = false
    await service.request(probe)
    await expect(service.request(request)).rejects.toThrow()
    await service.request({
      ...live,
      kind: 'billing',
      provider: 'claude',
      change: { kind: 'enable', key: 'fake-loopbox', acknowledged: true, save: false }
    })
    const paid = await service.request({ ...request, route: 'api' })
    expect(paid.sessions[2]).toMatchObject({ provider: 'claude', route: 'api', events: [] })
    await service.request({ ...live, kind: 'billing', provider: 'claude', change: { kind: 'disable' } })
    await expect(service.request({ ...request, route: 'api' })).rejects.toThrow()
    expect(sent).not.toHaveBeenCalled()
    expect(repo.restore('filter')).toHaveLength(3)
  } finally {
    service.close()
    store.close()
  }
})
