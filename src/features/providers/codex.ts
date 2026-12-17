import { randomUUID } from 'node:crypto'
import type { Id, Route } from '../../shared/contracts'
import { resolveConnection } from '../billing/connection'
import { frame, type ProviderAdapter } from './adapter'

export class CodexLoginRequired extends Error {
  constructor() {
    super(
      'CodeMoru 전용 Codex 프로필에 로그인이 필요합니다. AI 세션의 연결 설정에서 Codex를 선택하고 ‘ChatGPT로 로그인’을 눌러 주세요.'
    )
  }
}

export interface Packet {
  id?: string | number
  method: string
  params: Record<string, unknown>
}
export interface Rpc {
  request<T>(method: string, params: unknown): Promise<T>
  notify(method: string): void
  reply(id: string | number, result: unknown): void
  next(): Promise<Packet>
  close(): void
}
interface Thread {
  thread: { id: string; status: { type: string } }
  sandbox: { type: string; networkAccess: boolean }
  approvalPolicy: string
}
async function initialize(rpc: Rpc) {
  await rpc.request('initialize', {
    clientInfo: { name: 'codemoru', title: 'CodeMoru', version: '0.1.0' },
    capabilities: {}
  })
  rpc.notify('initialized')
}
export async function loginCodex(rpc: Rpc, open: (url: string) => Promise<void>) {
  try {
    await initialize(rpc)
    const result = await rpc.request<{ authUrl: string; loginId: string }>('account/login/start', {
      type: 'chatgpt'
    })
    const auth = new URL(result.authUrl)
    if (auth.origin !== 'https://auth.openai.com' || auth.username || auth.password) throw new Error('auth')
    await open(auth.href)
    while (true) {
      const { method, params } = await rpc.next()
      if (method === 'account/login/completed' && params.loginId === result.loginId) {
        if (params.success !== true) throw new Error('auth')
        return
      }
    }
  } finally {
    rpc.close()
  }
}

export function createCodexAdapter(rpc: Rpc, route: Route, key?: string): ProviderAdapter {
  let ready = false
  let threadId = '',
    turnId = '',
    local = ''
  let pending: { token: string; rpcId: string | number; kind: string } | undefined
  let decision: string | undefined
  async function authenticate() {
    if (ready) return
    if (route === 'demo' || (route === 'api' && !key)) throw new Error('blocked')
    await initialize(rpc)
    if (route === 'api') await rpc.request('account/login/start', { type: 'apiKey', apiKey: key })
    const result = await rpc.request<{ account: { type: string } | null }>('account/read', {
      refreshToken: false
    })
    if (route === 'subscription' && result.account === null) throw new CodexLoginRequired()
    const type = result.account?.type
    if (
      (route === 'api' && type !== 'apiKey') ||
      resolveConnection({
        provider: 'codex',
        selected: route,
        supported: true,
        authenticated: type === 'chatgpt',
        enabled: !!key,
        acknowledged: !!key,
        hasKey: !!key
      }) !== route
    )
      throw new Error('auth')
    ready = true
  }
  async function thread(id: string | null, model?: string) {
    await authenticate()
    if (id) {
      const { thread } = await rpc.request<Thread>('thread/read', { threadId: id, includeTurns: false })
      if (thread.id !== id || !['idle', 'notLoaded'].includes(thread.status.type)) throw new Error('active')
    }
    const result = await rpc.request<Thread>(id ? 'thread/resume' : 'thread/start', {
      ...(id ? { threadId: id, excludeTurns: true } : {}),
      model: model || undefined,
      approvalPolicy: 'on-request',
      sandbox: 'read-only',
      developerInstructions: 'This is a text conversation. Do not execute tools, delegate or access files.'
    })
    if (
      result.sandbox?.type !== 'readOnly' ||
      result.sandbox.networkAccess !== false ||
      result.approvalPolicy !== 'on-request' ||
      !result.thread.id ||
      (id && result.thread.id !== id)
    )
      throw new Error('permissions')
    threadId = result.thread.id
  }
  return {
    async capabilities() {
      await authenticate()
      const models = await rpc.request<{ data: { model: string; displayName?: string; hidden?: boolean }[] }>(
        'model/list',
        {}
      )
      const skills = await rpc
        .request<{ data: { skills: { name: string }[] }[] }>('skills/list', {})
        .catch(() => null)
      return {
        provider: 'codex',
        route,
        models: models.data
          .filter((m) => !m.hidden)
          .map((m) => ({ value: m.model, displayName: m.displayName || m.model })),
        skills: skills?.data.flatMap((g) => g.skills.map((s) => s.name)) ?? [],
        skillLookup: skills ? 'available' : 'failed',
        stream: true,
        cancel: true,
        resume: true,
        approval: true,
        note: 'Codex 연결 확인 · 대화 전용 · 명령·파일 수정·스킬 실행 차단'
      }
    },
    async *start(input) {
      if (input.permissions !== 'conversation' || input.session.provider !== 'codex' || input.route !== route)
        throw new Error('blocked')
      local = input.turnId
      await thread(input.session.thread, input.model)
      yield { kind: 'remote', payload: { thread: threadId } }
      const response = await rpc.request<{ turn: { id: string } }>('turn/start', {
        threadId,
        input: [{ type: 'text', text: input.text, text_elements: [] }],
        model: input.model || undefined,
        approvalPolicy: 'on-request',
        sandboxPolicy: { type: 'readOnly', networkAccess: false }
      })
      turnId = response.turn.id
      if (!turnId) throw new Error('turn')
      yield { kind: 'remote', payload: { remoteTurn: turnId } }
      let streamed = false
      while (true) {
        const { id, method, params: p } = await rpc.next()
        if (decision) {
          yield frame('decision', decision)
          decision = undefined
        }
        if (id !== undefined) {
          if (p.threadId !== threadId || p.turnId !== turnId || pending) throw new Error('scope')
          if (
            ![
              'item/commandExecution/requestApproval',
              'item/fileChange/requestApproval',
              'item/permissions/requestApproval'
            ].includes(method)
          )
            throw new Error('unsupported')
          pending = { token: randomUUID(), rpcId: id, kind: method }
          yield {
            kind: 'approval',
            payload: {
              requestId: pending.token,
              permitted: false,
              text:
                '실행 범위 밖의 요청 · ' +
                method +
                ' · ' +
                String(p.command ?? p.reason ?? '파일 및 권한 변경')
            }
          }
          continue
        }
        if (p.threadId !== threadId) continue
        if (method === 'turn/completed') {
          const turn = p.turn as { id: string; status: string }
          if (turn.id !== turnId) continue
          if (pending && turn.status === 'completed')
            yield frame('failed', '승인 요청이 해결되지 않은 상태에서 연결이 종료되었습니다.')
          else if (turn.status === 'completed') yield frame('completed', '')
          else if (turn.status === 'interrupted') yield frame('cancelled', '중단되었습니다.')
          else yield frame('failed', 'Codex 실행 실패 · 인증과 한도를 확인하세요.')
          return
        }
        if (p.turnId !== turnId) continue
        if (method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
          streamed = true
          yield frame('delta', p.delta)
        } else if (method === 'item/started' || method === 'item/completed') {
          const item = p.item as { type: string; text?: string }
          if (method === 'item/started') {
            streamed = false
            if (!['agentMessage', 'userMessage', 'reasoning'].includes(item.type))
              yield frame('tool', item.type)
          } else if (item.type === 'agentMessage' && !streamed && item.text) yield frame('delta', item.text)
        }
      }
    },
    async decide(token, allow) {
      if (!pending || token !== pending.token || allow) throw new Error('deny')
      const { rpcId, kind } = pending
      pending = undefined
      rpc.reply(
        rpcId,
        kind === 'item/permissions/requestApproval'
          ? { permissions: {}, scope: 'turn' }
          : { decision: 'decline' }
      )
      decision = '권한 요청을 거절했습니다.'
    },
    async cancel(id: Id) {
      if (id === local && threadId && turnId)
        await rpc.request('turn/interrupt', { threadId, turnId }).catch(() => {})
      rpc.close()
    },
    async resume(id) {
      if (!id) throw new Error('missing')
      await thread(id)
    },
    close() {
      rpc.close()
    }
  }
}
