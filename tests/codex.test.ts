import { expect, test, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './temp'
import { codexTransport } from '../src/features/providers/codexTransport'
import { controller } from '../src/features/sessions/controller'
import { openStore } from '../src/main/storage/open'
import { createCodexAdapter, type Rpc } from '../src/features/providers/codex'
import type { TurnInput } from '../src/features/providers/adapter'
const input: TurnInput = {
  permissions: 'conversation',
  session: {
    id: 'session',
    turnId: null,
    provider: 'codex',
    title: 'Loopbox',
    spaceId: 'space',
    status: 'waitingInput',
    role: 'free',
    parentId: null,
    model: '',
    draft: '',
    thread: null,
    route: null
  },
  turnId: 'local',
  route: 'subscription',
  text: 'hello',
  model: 'demo'
}
function protocol(account: string | null = 'chatgpt') {
  const calls: string[] = [],
    results: unknown[] = []
  const ids = { threadId: 'thread', turnId: 'turn' }
  const packets = [
    { method: 'item/agentMessage/delta', params: { ...ids, turnId: 'old', delta: 'old' } },
    { method: 'item/agentMessage/delta', params: { ...ids, delta: 'hello' } },
    { method: 'item/fileChange/requestApproval', id: 7, params: { ...ids, itemId: 'edit' } },
    { method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } } }
  ]
  const thread = {
    thread: { id: 'thread', status: { type: 'idle' } },
    sandbox: { type: 'readOnly', networkAccess: false },
    approvalPolicy: 'on-request'
  }
  const answers: Record<string, unknown> = {
    initialize: {},
    'account/read': { account: account ? { type: account } : null },
    'model/list': { data: [{ model: 'demo' }] },
    'skills/list': { data: [] },
    'thread/start': thread,
    'thread/read': thread,
    'thread/resume': thread,
    'turn/start': { turn: { id: 'turn' } }
  }
  const rpc: Rpc = {
    async request<T>(method: string) {
      calls.push(method)
      return answers[method] as T
    },
    notify() {},
    reply(id, result) {
      results.push({ id, result })
    },
    async next() {
      const p = packets.shift()
      if (!p) throw new Error('exit')
      return p
    },
    close() {}
  }
  return { rpc, calls, results, packets }
}
test('codexApproval', async () => {
  const { rpc, results } = protocol()
  const adapter = createCodexAdapter(rpc, 'subscription')
  const events = []
  for await (const e of adapter.start(input)) {
    events.push(e)
    if (e.kind === 'approval') {
      expect(e.payload.permitted).toBe(false)
      await adapter.decide(e.payload.requestId!, false)
      await expect(adapter.decide(e.payload.requestId!, false)).rejects.toThrow()
    }
  }
  expect(events.map((e) => e.kind)).toContain('approval')
  expect(events.filter((e) => e.kind === 'delta').map((e) => e.payload.text)).toEqual(['hello'])
  expect(results).toEqual([{ id: 7, result: { decision: 'decline' } }])
  expect(events.at(-1)?.kind).toBe('completed')
})
test('wrong login blocks before any thread or paid request', async () => {
  const { rpc, calls } = protocol('apiKey')
  await expect(createCodexAdapter(rpc, 'subscription').capabilities()).rejects.toThrow()
  expect(calls).toEqual(['initialize', 'account/read'])
})
test('resume reads the remote state without starting a new turn', async () => {
  const { rpc, calls } = protocol()
  await createCodexAdapter(rpc, 'subscription').resume('thread')
  expect(calls).toContain('thread/read')
  expect(calls).toContain('thread/resume')
  expect(calls).not.toContain('turn/start')
})
test('lost transport cannot manufacture completion', async () => {
  const { rpc, packets } = protocol()
  packets.length = 2
  const stream = createCodexAdapter(rpc, 'subscription').start(input)
  await expect(
    (async () => {
      for await (const e of stream) expect(e.kind).not.toBe('completed')
    })()
  ).rejects.toThrow()
})
test('a pending permission request cannot silently become a successful turn', async () => {
  const { rpc, results } = protocol()
  const adapter = createCodexAdapter(rpc, 'subscription')
  const events = []
  for await (const event of adapter.start(input)) events.push(event)
  expect(events.at(-1)?.kind).toBe('failed')
  expect(results).toEqual([])
})
test('Codex subscription keeps the system home for Keychain and isolates CODEX_HOME', async () => {
  const dir = tempDir()
  const home = join(dir, 'Loopbox')
  writeFileSync(
    join(dir, 'codex'),
    `#!/bin/sh
read -r request
printf '{"id":1,"result":{"home":"%s","profile":"%s","key":"%s"}}\\n' "$HOME" "$CODEX_HOME" "$OPENAI_API_KEY"
`,
    { mode: 0o700 }
  )
  vi.stubEnv('PATH', dir)
  vi.stubEnv('HOME', home)
  vi.stubEnv('CODEX_HOME', join(dir, 'other'))
  vi.stubEnv('OPENAI_API_KEY', 'fake-key')
  try {
    const client = codexTransport(dir, 'subscription')
    try {
      expect(await client.request('initialize', {})).toEqual({
        home,
        profile: join(dir, 'codex-subscription'),
        key: ''
      })
    } finally {
      client.close()
    }
  } finally {
    vi.unstubAllEnvs()
  }
})

test('signed-out Codex explains how to log in for both connection checks and failed sends', async () => {
  const store = openStore('live', tempDir())
  store.db.exec(
    "INSERT INTO projects(id,name) VALUES('loopbox','Loopbox'); INSERT INTO spaces(id,projectId,topic) VALUES('filter','loopbox','필터')"
  )
  const { rpc, calls } = protocol(null)
  const service = controller(
    store,
    () => {},
    () => createCodexAdapter(rpc, 'subscription')
  )
  const base = { mode: 'live', spaceId: 'filter' } as const
  try {
    const check = await service.request({ ...base, kind: 'probe', provider: 'codex', route: 'subscription' })
    const session = await service.request({ ...base, kind: 'create', provider: 'codex', title: 'Loopbox' })
    await service.request({
      ...base,
      kind: 'send',
      id: session.selected!,
      model: '',
      text: '테스트',
      route: 'subscription'
    })
    await vi.waitFor(async () => {
      const result = await service.request({ ...base, kind: 'list' })
      const last = result.sessions[0].events.at(-1)!
      expect(last.kind).toBe('failed')
      expect(last.payload.text).toContain('ChatGPT로 로그인')
    })
    expect(check.connections.codex.note).toContain('ChatGPT로 로그인')
    expect(calls).toEqual(['initialize', 'account/read', 'initialize', 'account/read'])
  } finally {
    service.close()
    store.close()
  }
})
