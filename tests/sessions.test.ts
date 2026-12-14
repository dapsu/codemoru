import { test, expect } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { sessions } from '../src/features/sessions/events'
import { tempDir } from './temp'

test('restoreWithoutReplay', () => {
  const root = tempDir()
  const store = openStore('demo', root)
  const repo = sessions(store)
  const s = repo.create('filter', 'codex', '작업')
  const turn = repo.begin(s.id, '안녕', 'demo')
  const event = {
    sessionId: s.id,
    turnId: turn,
    eventId: 'a',
    seq: 2,
    kind: 'delta',
    payload: { text: '두 번째' }
  } as const
  expect(repo.record(event)).toBe(true)
  expect(repo.record(event)).toBe(false)
  repo.record({ ...event, eventId: 'b', seq: 1, payload: { text: '첫 번째' } })
  expect(repo.restore('filter')[0].events.map((e) => e.payload.text)).toEqual(['안녕', '첫 번째', '두 번째'])
  store.close()
  const next = openStore('demo', root)
  const resumed = sessions(next)
  expect(resumed.restore('filter')[0].status).toBe('interrupted')
  expect(resumed.record({ ...event, eventId: 'late', seq: 3, kind: 'completed' })).toBe(false)
  expect(resumed.restore('filter')[0].events).toHaveLength(3)
  expect(resumed.restore('login')).toEqual([])
  expect(() => resumed.begin(s.id, '다시', 'demo')).toThrow()
  next.close()
})

test('cancelled turn stays cancelled, waiting indicator follows its Space', () => {
  const store = openStore('demo', tempDir())
  const repo = sessions(store)
  const session = repo.create('filter', 'claude', '분석')
  const turnId = repo.begin(session.id, '확인', 'demo')
  const event = {
    sessionId: session.id,
    turnId,
    eventId: 'approval',
    seq: 1,
    kind: 'approval',
    payload: { requestId: 'a', text: '테스트' }
  } as const
  repo.record(event)
  expect(repo.waiting()).toEqual({ filter: 1 })
  repo.record({ ...event, eventId: 'stop', seq: 2, kind: 'cancelled' })
  expect(repo.record({ ...event, eventId: 'late', seq: 3, kind: 'completed' })).toBe(false)
  expect(repo.restore('filter')[0].status).toBe('cancelled')
  expect(repo.waiting()).toEqual({})
  store.close()
})

test('fake provider streams before approval and never replays on restart', async () => {
  const { controller } = await import('../src/features/sessions/controller')
  const home = tempDir()
  const store = openStore('demo', home)
  const service = controller(store, () => {})
  const base = { spaceId: 'filter', mode: 'demo' } as const
  const { selected: id } = await service.request({
    ...base,
    kind: 'create',
    title: '테스트',
    provider: 'codex'
  })
  await service.request({ ...base, kind: 'send', id: id!, text: '트랙', model: '', route: 'demo' })
  const repo = sessions(store)
  const { vi } = await import('vitest')
  await vi.waitFor(() => expect(repo.get(id!).status).toBe('waitingApproval'))
  expect(repo.restore('filter')[0].events.map((e) => e.kind)).toEqual(['user', 'delta', 'tool', 'approval'])
  service.close()
  store.close()
  const next = openStore('demo', home)
  let sends = 0
  const restored = controller(next, () => {
    sends++
  })
  const data = await restored.request({ ...base, kind: 'list' })
  expect(data.sessions[0].status).toBe('interrupted')
  expect(sends).toBe(0)
  restored.close()
  next.close()
})

test('deleteSession removes only the selected local conversation and restores the remaining selection', async () => {
  const { controller } = await import('../src/features/sessions/controller')
  const home = tempDir()
  const store = openStore('demo', home)
  const repo = sessions(store)
  const service = controller(store, () => {})
  const base = { mode: 'demo', spaceId: 'filter', kind: 'deleteSession' } as const
  const other = repo.create('login', 'codex', '로그인')
  const lead = repo.create('filter', 'codex', '대표', 'lead')
  const child = repo.create('filter', 'claude', '개별', 'child', lead.id)
  repo.draft(child.id, '남길 초안', 'Loopbox')
  const turnId = repo.begin(lead.id, '필터', 'demo')
  repo.record({
    sessionId: lead.id,
    turnId,
    eventId: 'ask',
    seq: 1,
    kind: 'input',
    payload: { text: '확인' }
  })
  const request = { ...base, id: lead.id, turnId }
  await expect(service.request(request)).rejects.toThrow()
  repo.select('filter', lead.id)
  await expect(service.request({ ...request, spaceId: 'login' })).rejects.toThrow()
  await expect(service.request({ ...request, turnId: null })).rejects.toThrow()
  const result = await service.request(request)
  expect(result.selected).toBe(child.id)
  expect(result.sessions).toMatchObject([
    { id: child.id, role: 'free', parentId: null, draft: '남길 초안', model: 'Loopbox' }
  ])
  expect(result.waiting).toEqual({})
  expect(repo.snapshot('login').selected).toBe(other.id)
  for (const table of ['session_turns', 'session_events']) {
    expect(store.db.prepare('SELECT 1 FROM ' + table + ' WHERE sessionId=?').get(lead.id)).toBeUndefined()
  }
  expect(store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  service.close()
  store.close()
  const next = openStore('demo', home)
  const restored = controller(next, () => {})
  const data = await restored.request({ ...base, kind: 'list' })
  expect(data.selected).toBe(child.id)
  expect(data.sessions).toHaveLength(1)
  expect(await restored.request({ ...base, id: child.id, turnId: null })).toMatchObject({
    selected: null,
    sessions: []
  })
  restored.close()
  next.close()
})

test('deleteSession rejects active turns, approvals and archived Spaces', async () => {
  const { controller } = await import('../src/features/sessions/controller')
  const store = openStore('demo', tempDir())
  const repo = sessions(store)
  const service = controller(store, () => {})
  const { id } = repo.create('filter', 'claude', 'Loopbox')
  const turnId = repo.begin(id, '필터', 'demo')
  const request = { mode: 'demo', spaceId: 'filter', kind: 'deleteSession', id, turnId } as const
  await expect(service.request(request)).rejects.toThrow()
  repo.record({
    sessionId: id,
    turnId,
    eventId: 'ask',
    seq: 1,
    kind: 'approval',
    payload: { requestId: 'r' }
  })
  await expect(service.request(request)).rejects.toThrow()
  repo.record({ sessionId: id, turnId, eventId: 'stop', seq: 2, kind: 'cancelled', payload: {} })
  store.db.prepare('UPDATE spaces SET archived=1 WHERE id=?').run('filter')
  await expect(service.request(request)).rejects.toThrow()
  expect(repo.restore('filter')[0].events).toHaveLength(3)
  store.db.prepare('UPDATE spaces SET archived=0 WHERE id=?').run('filter')
  expect((await service.request(request)).sessions).toEqual([])
  service.close()
  store.close()
})
