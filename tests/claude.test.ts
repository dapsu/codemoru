import { test, expect, vi } from 'vitest'
import {
  createClaudeAdapter,
  subscriptionLogin,
  type ClaudeTransport
} from '../src/features/providers/claude'
import type { TurnInput, ProviderAdapter } from '../src/features/providers/adapter'
const input: TurnInput = {
  permissions: 'conversation',
  session: {
    id: 'session',
    turnId: null,
    provider: 'claude',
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
  model: ''
}
function fixture() {
  const status = vi.fn(async () => true)
  const close = vi.fn()
  const packets: unknown[] = [
    { type: 'system', subtype: 'init', session_id: 'remote', tools: [] },
    {
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hello' } }
    },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } },
    { type: 'result', session_id: 'remote', is_error: false, permission_denials: [] }
  ]
  const stream = async function* () {
    yield* packets
  }
  const client: ClaudeTransport = {
    status,
    models: vi.fn(async () => [{ value: 'loopbox-latest', displayName: 'Loopbox 최신' }]),
    cli: vi.fn(stream),
    sdk: vi.fn(stream),
    hasSession: async (id) => id === 'remote',
    close
  }
  return { status, close, client, packets }
}
async function collect(adapter: ProviderAdapter, turn = input) {
  const events = []
  for await (const e of adapter.start(turn)) events.push(e)
  return events
}
test('noBorrowedLogin', async () => {
  const { client, status } = fixture()
  await expect(collect(createClaudeAdapter(client, 'api'), { ...input, route: 'api' })).rejects.toThrow()
  expect(status).not.toHaveBeenCalled()
  const cli = createClaudeAdapter(client, 'subscription')
  expect((await cli.capabilities()).provider).toBe('claude')
  status.mockResolvedValue(false)
  await expect(collect(cli)).rejects.toThrow()
  status.mockRejectedValue(new Error('missing'))
  await expect(collect(cli)).rejects.toThrow()
  expect(client.sdk).not.toHaveBeenCalled()
  expect(client.cli).not.toHaveBeenCalled()
  const login = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }
  expect(subscriptionLogin(login)).toBe(true)
  expect(subscriptionLogin({ ...login, apiKeySource: 'environment' })).toBe(false)
  expect(subscriptionLogin({ ...login, authMethod: 'api_key' })).toBe(false)
})
test('CLI converts deltas once and denies tool requests without fallback', async () => {
  const { client, packets, close } = fixture()
  packets[3] = { type: 'result', is_error: true, permission_denials: [{ tool_name: 'Write' }] }
  const adapter = createClaudeAdapter(client, 'subscription')
  const events = await collect(adapter)
  expect(events.map((e) => e.kind)).toEqual(['remote', 'delta', 'tool', 'failed'])
  await expect(adapter.decide('unknown', true)).rejects.toThrow()
  await adapter.cancel(input.turnId)
  expect(close).toHaveBeenCalled()
  expect(client.sdk).not.toHaveBeenCalled()
  await adapter.resume('remote')
  await expect(adapter.resume('missing')).rejects.toThrow()
})
test('explicit API only uses SDK and rejects truncated streams', async () => {
  const { client, packets } = fixture()
  const turn = { ...input, route: 'api' } as const
  const adapter = createClaudeAdapter(client, 'api', 'test-only')
  expect((await collect(adapter, turn)).at(-1)?.kind).toBe('completed')
  expect(client.status).not.toHaveBeenCalled()
  expect(client.cli).not.toHaveBeenCalled()
  expect(client.sdk).toHaveBeenCalledOnce()
  packets.pop()
  await expect(collect(adapter, turn)).rejects.toThrow()
})
test('CLI must confirm the empty tool list before accepting the stream', async () => {
  const { client, packets } = fixture()
  packets[0] = { type: 'system', subtype: 'init', session_id: 'remote' }
  await expect(collect(createClaudeAdapter(client, 'subscription'))).rejects.toThrow()
  expect(client.sdk).not.toHaveBeenCalled()
})
test('reads signed-in CLI model names without starting a conversation', async () => {
  const { client, status } = fixture()
  const adapter = createClaudeAdapter(client, 'subscription')
  expect((await adapter.capabilities()).models).toEqual([
    { value: 'loopbox-latest', displayName: 'Loopbox 최신' }
  ])
  expect(client.cli).not.toHaveBeenCalled()
  expect(client.sdk).not.toHaveBeenCalled()
  status.mockResolvedValue(false)
  await expect(adapter.capabilities()).rejects.toThrow()
  expect(client.models).toHaveBeenCalledOnce()
})
