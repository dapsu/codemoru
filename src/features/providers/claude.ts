import type { ModelOption, Route } from '../../shared/contracts'
import { frame, type ProviderAdapter, type TurnInput } from './adapter'

export interface ClaudeTransport {
  status(): Promise<boolean>
  models(): Promise<ModelOption[]>
  cli(input: TurnInput): AsyncIterable<unknown>
  sdk(input: TurnInput, key: string): AsyncIterable<unknown>
  hasSession(id: string): Promise<boolean>
  close(): void
}

export function subscriptionLogin(data: Record<string, unknown>) {
  return (
    data.loggedIn === true &&
    data.authMethod === 'claude.ai' &&
    data.apiProvider === 'firstParty' &&
    !data.apiKeySource
  )
}
interface Message {
  type: string
  subtype?: string
  session_id?: string
  tools?: string[]
  event?: { type: string; delta?: { type: string; text?: string } }
  message?: { content: { type: string; text?: string }[] }
  is_error?: boolean
  permission_denials?: { tool_name: string }[]
}
export function createClaudeAdapter(client: ClaudeTransport, route: Route, key?: string): ProviderAdapter {
  let local = ''
  async function check() {
    if (route === 'subscription' && !key && (await client.status())) return
    if (route === 'api' && key) return
    throw new Error('blocked')
  }
  async function resume(id: string) {
    await check()
    if (!id || !(await client.hasSession(id))) throw new Error('missing')
  }
  return {
    async capabilities() {
      await check()
      const models = route === 'subscription' ? await client.models() : []
      return {
        provider: 'claude',
        route,
        models,
        skills: [],
        skillLookup: 'unsupported',
        stream: true,
        cancel: true,
        resume: true,
        approval: false,
        note:
          (route === 'subscription' ? 'Claude Code 로그인 확인' : 'API 키 설정됨') +
          ' · 대화 전용 · 도구와 스킬 차단'
      }
    },
    async *start(input) {
      if (
        input.permissions !== 'conversation' ||
        input.route !== route ||
        input.session.provider !== 'claude'
      )
        throw new Error('blocked')
      local = input.turnId
      const previous = input.session.thread
      if (previous) await resume(previous)
      else await check()
      const stream = route === 'api' ? client.sdk(input, key!) : client.cli(input)
      let thread = '',
        streamed = false
      for await (const packet of stream) {
        const msg = packet as Message
        if (msg.type === 'system' && msg.subtype === 'init') {
          if (
            thread ||
            !msg.session_id ||
            (previous && msg.session_id !== previous) ||
            !Array.isArray(msg.tools) ||
            msg.tools.length
          )
            throw new Error('scope')
          thread = msg.session_id
          yield { kind: 'remote', payload: { thread } }
          continue
        }
        if (!thread || (msg.session_id && msg.session_id !== thread)) throw new Error('scope')
        if (msg.type === 'stream_event') {
          const e = msg.event
          if (e?.type === 'message_start') streamed = false
          if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) {
            streamed = true
            yield frame('delta', e.delta.text)
          }
        } else if (msg.type === 'assistant') {
          for (const block of msg.message?.content ?? []) {
            if (block.type === 'text' && block.text && !streamed) yield frame('delta', block.text)
          }
        } else if (msg.type === 'result') {
          for (const denial of msg.permission_denials ?? [])
            yield frame('tool', '권한 거절 · ' + denial.tool_name)
          if (msg.is_error !== false || msg.permission_denials?.length)
            yield frame('failed', 'Claude 실행 실패 · 권한과 사용 한도를 확인하세요.')
          else yield frame('completed', '')
          return
        }
      }
      throw new Error('disconnected')
    },
    async decide() {
      throw new Error('deny')
    },
    async cancel(id) {
      if (id === local) client.close()
    },
    resume,
    close: () => client.close()
  }
}
