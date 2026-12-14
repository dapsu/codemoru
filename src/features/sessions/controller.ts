import { randomUUID } from 'node:crypto'
import type { Store } from '../../main/storage/open'
import type { ChatRequest, Id, Provider, Route, EventKind, EventPayload } from '../../shared/contracts'
import type { ProviderAdapter } from '../providers/adapter'
import { sessions, active } from './events'
import { fake } from './fake'

interface Job {
  turn: Id
  adapter: ProviderAdapter
  emit: (kind: EventKind, payload: EventPayload) => boolean
  approval?: EventPayload
}
export function controller(store: Store, notify: () => void) {
  const repo = sessions(store)
  const jobs = new Map<Id, Job>()
  let closed = false
  const checks = new Set<ProviderAdapter>()
  const resuming = new Set<Id>()
  function connect(provider: Provider, route: Route) {
    if (store.mode === 'demo' && route === 'demo') return fake(provider)
    throw new Error('blocked')
  }
  function send(action: Extract<ChatRequest, { kind: 'send' }>) {
    const { id, route, text, model } = action
    const session = repo.get(id)
    if (jobs.has(id) || active(session.status) || session.status === 'interrupted') throw new Error('busy')
    if (session.route && session.route !== route) throw new Error('route')
    const adapter = connect(session.provider, route)
    let turn: Id
    try {
      turn = repo.begin(id, text, route, model)
    } catch (error) {
      adapter.close()
      throw error
    }
    let seq = 0
    const job: Job = {
      turn,
      adapter,
      emit(kind, payload) {
        if (closed || jobs.get(id) !== job) return false
        const ok = repo.record({
          sessionId: id,
          turnId: turn,
          eventId: randomUUID(),
          seq: ++seq,
          kind,
          payload
        })
        if (ok) notify()
        return ok
      }
    }
    jobs.set(id, job)
    async function consume() {
      try {
        for await (const event of adapter.start({
          session,
          turnId: turn,
          text,
          model,
          route,
          permissions: 'conversation'
        })) {
          if (closed || jobs.get(id) !== job) break
          if (event.kind === 'approval') {
            if (job.approval) throw new Error('approval')
            job.approval = event.payload
          }
          if (!job.emit(event.kind, event.payload)) break
          if (['input', 'failed', 'completed', 'cancelled'].includes(event.kind)) return
        }
        job.emit('failed', { text: '연결이 종료되었습니다.' })
      } catch {
        job.emit('failed', {
          text: '응답을 받지 못했습니다. 연결과 사용 한도를 확인하세요.'
        })
      } finally {
        if (jobs.get(id) === job) jobs.delete(id)
        adapter.close()
      }
    }
    void consume()
  }
  async function request(action: ChatRequest) {
    const { spaceId } = action
    const space = store.db.prepare('SELECT archived FROM spaces WHERE id=?').get(spaceId)
    if (
      closed ||
      action.mode !== store.mode ||
      !space ||
      ('id' in action && repo.get(action.id).spaceId !== spaceId)
    )
      throw new Error('session')
    if (space.archived && !['list', 'select', 'cancel'].includes(action.kind)) throw new Error('archived')
    switch (action.kind) {
      case 'list':
        break
      case 'create':
        repo.create(spaceId, action.provider, action.title, action.role, action.parentId)
        break
      case 'select':
        repo.select(spaceId, action.id)
        break
      case 'deleteSession':
        if (jobs.has(action.id) || resuming.has(action.id)) throw new Error('busy')
        repo.deleteSession(spaceId, action.id, action.turnId)
        break
      case 'draft':
        repo.draft(action.id, action.text, action.model)
        break
      case 'send':
        send(action)
        break
      case 'cancel': {
        const job = jobs.get(action.id)
        if (!job || job.turn !== action.turnId) throw new Error('stale')
        job.emit('cancelled', { text: '사용자가 중단했습니다.' })
        jobs.delete(action.id)
        await job.adapter.cancel(job.turn).finally(() => job.adapter.close())
        break
      }
      case 'decide': {
        const job = jobs.get(action.id)
        if (
          !job ||
          job.turn !== action.turnId ||
          !job.approval ||
          job.approval.requestId !== action.requestId ||
          typeof action.allow !== 'boolean' ||
          (action.allow && !job.approval.permitted)
        )
          throw new Error('stale')
        job.approval = undefined
        await job.adapter.decide(action.requestId, action.allow)
        break
      }
      case 'resume': {
        const session = repo.get(action.id)
        if (resuming.has(action.id) || session.status !== 'interrupted' || !session.route)
          throw new Error('stale')
        const adapter = connect(session.provider, session.route)
        resuming.add(action.id)
        checks.add(adapter)
        try {
          await adapter.resume(session.thread ?? '')
          if (!closed) repo.reconnect(session.id)
        } finally {
          resuming.delete(action.id)
          checks.delete(adapter)
          adapter.close()
        }
        break
      }
      default:
        throw new Error('blocked')
    }
    return repo.snapshot(spaceId)
  }
  function close() {
    closed = true
    for (const job of jobs.values()) job.adapter.close()
    jobs.clear()
    for (const adapter of checks) adapter.close()
  }
  return {
    request,
    close,
    busy: () => jobs.size > 0 || checks.size > 0,
    activeIn: (spaceId: Id) => [...jobs.keys()].some((id) => repo.get(id).spaceId === spaceId)
  }
}
