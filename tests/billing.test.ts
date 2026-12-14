import { test, expect } from 'vitest'
import { resolveConnection, authEnvironment, billing } from '../src/features/billing/connection'
import { openStore } from '../src/main/storage/open'
import { tempDir } from './temp'
import { readFileSync } from 'node:fs'

test('noAutomaticBilling', async () => {
  const expired = {
    provider: 'codex',
    selected: 'subscription',
    supported: true,
    authenticated: false,
    enabled: true,
    acknowledged: true,
    hasKey: true
  } as const
  expect(resolveConnection(expired)).toBe('blocked')
  expect(resolveConnection({ ...expired, authenticated: true })).toBe('subscription')
  expect(resolveConnection({ ...expired, selected: 'api' })).toBe('api')
  expect(resolveConnection({ ...expired, selected: 'api', acknowledged: false })).toBe('blocked')
  const store = openStore('live', tempDir())
  let reads = 0
  const service = billing(store, {
    read: async () => {
      reads++
      return 'fake-key'
    },
    write: async () => {},
    remove: async () => {}
  })
  await service.update('codex', { kind: 'enable', acknowledged: true, key: 'test-secret-value', save: false })
  expect(service.info('claude').enabled).toBe(false)
  expect(() => service.key('claude', 'api')).toThrow()
  expect(service.key('codex', 'subscription')).toBeUndefined()
  expect(reads).toBe(0)
  expect(service.key('codex', 'api')).toBe('test-secret-value')
  expect(JSON.stringify(service.info('codex'))).not.toContain('test-secret-value')
  expect(readFileSync(store.path).includes('test-secret-value')).toBe(false)
  expect(service.redact('bad test-secret-value')).not.toContain('test-secret-value')
  await service.update('codex', { kind: 'disable' })
  expect(() => service.key('codex', 'api')).toThrow()
  store.close()
})
test('subscription drops inherited provider secrets and routing overrides', () => {
  const env = authEnvironment({
    PATH: '/bin',
    HOME: '/tmp',
    OPENAI_API_KEY: 'a',
    ANTHROPIC_API_KEY: 'b',
    ANTHROPIC_BASE_URL: 'x',
    CLAUDE_CODE_OAUTH_TOKEN: 'y',
    NODE_OPTIONS: 'z'
  })
  expect(Object.values(env)).not.toEqual(expect.arrayContaining(['a']))
  for (const k of [
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'NODE_OPTIONS'
  ])
    expect(env).not.toHaveProperty(k)
})
test('never crosses routes or persists provider credentials in running sessions', async () => {
  const { controller } = await import('../src/features/sessions/controller')
  const { sessions } = await import('../src/features/sessions/events')
  const { vi } = await import('vitest')
  const store = openStore('live', tempDir())
  store.db.exec(
    "INSERT INTO projects(id,name) VALUES('loopbox','Loopbox'); INSERT INTO spaces(id,projectId,topic) VALUES('filter','loopbox','필터')"
  )
  const testKey = 'test-secret-value'
  const calls: string[] = []
  const service = controller(
    store,
    () => {},
    (provider, route, key) => ({
      async capabilities() {
        throw new Error('expired')
      },
      async *start(input) {
        calls.push(route)
        if (route === 'subscription') throw new Error(testKey)
        yield { kind: 'delta', payload: { text: key!.slice(0, 5) } }
        yield { kind: 'delta', payload: { text: key!.slice(5) } }
        yield { kind: 'delta', payload: { text: ' ' + input.permissions } }
        yield { kind: 'completed', payload: {} }
      },
      async decide() {},
      async cancel() {},
      async resume() {},
      close() {}
    })
  )
  const repo = sessions(store)
  const base = { mode: 'live', spaceId: 'filter' } as const
  const id = repo.create('filter', 'codex', 'Loopbox').id
  const input = { ...base, kind: 'send', id, text: '테스트', model: '', route: 'api' } as const
  await expect(service.request(input)).rejects.toThrow()
  await service.request({
    ...base,
    kind: 'billing',
    provider: 'codex',
    change: { kind: 'enable', acknowledged: true, key: testKey, save: false }
  })
  await service.request({ ...input, route: 'subscription' })
  await vi.waitFor(() => expect(repo.get(id).status).toBe('failed'))
  await expect(service.request(input)).rejects.toThrow()
  expect(calls).toEqual(['subscription'])
  const fresh = repo.create('filter', 'codex', '테스트').id
  await service.request({ ...input, id: fresh })
  await vi.waitFor(() => expect(repo.get(fresh).status).toBe('completed'))
  const content = repo
    .restore('filter')
    .flatMap((s) => s.events.map((e) => e.payload.text))
    .join('')
  expect(content).not.toContain(testKey)
  expect(content).toContain('conversation')
  expect(readFileSync(store.path).includes(testKey)).toBe(false)
  service.close()
  store.close()
})
test('overlapping secret prefixes are not written at stream boundaries', async () => {
  const store = openStore('live', tempDir())
  const service = billing(store)
  const key = 'test-key-test'
  await service.update('claude', { kind: 'enable', acknowledged: true, key, save: false })
  for (let i = 1; i < key.length; i++) {
    const filter = service.streamFilter()
    expect(filter(key.slice(0, i)) + filter(key.slice(i)) + filter()).toBe('[비공개]')
  }
  store.close()
})
