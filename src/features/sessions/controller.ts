import { versions } from '../artifacts/versions'
import { confirmations, applySkill, invokeNative } from '../runs/skillExecution'
import { proposals } from '../runs/proposal'
import { skillCatalog } from '../agents/skills'
import { scheduler } from '../runs/scheduler'
import { setTimeout as delay } from 'node:timers/promises'
import { handoff, handoffTargets } from './handoff'
import { billing } from '../billing/connection'
import { randomUUID } from 'node:crypto'
import type { Store } from '../../main/storage/open'
import type { ChatRequest, Id, Provider, Route, EventKind, EventPayload } from '../../shared/contracts'
import type { ProviderAdapter } from '../providers/adapter'
import { CodexLoginRequired } from '../providers/codex'
import { sessions, active } from './events'
import { fake } from './fake'

export type Factory = (provider: Provider, route: Route, key?: string) => ProviderAdapter
interface Job {
  turn: Id
  adapter: ProviderAdapter
  emit: (kind: EventKind, payload: EventPayload) => boolean
  approval?: EventPayload
}
export function controller(store: Store, notify: () => void, live?: Factory) {
  const repo = sessions(store)
  const costs = billing(store)
  const native = new Map<Provider, NonNullable<ProviderAdapter['native']>['supports']>()
  const catalog = skillCatalog(
    store,
    costs.info,
    (provider, model, option) => native.get(provider)?.(option.name, option.digest, model) ?? false
  )
  const jobs = new Map<Id, Job>()
  let closed = false
  const checks = new Set<ProviderAdapter>()
  const resuming = new Set<Id>()
  let updating = false
  function connect(provider: Provider, route: Route) {
    if (
      updating ||
      !['codex', 'claude'].includes(provider) ||
      !['subscription', 'api', 'demo'].includes(route)
    )
      throw new Error('blocked')
    if (store.mode === 'demo' && route === 'demo') return fake(provider)
    if (store.mode === 'live' && route !== 'demo' && live)
      return live(provider, route, costs.key(provider, route))
    throw new Error('blocked')
  }
  let runRevision = 0
  const runs = scheduler(store, {
    notify() {
      runRevision++
      notify()
    },
    checkText(text) {
      if (costs.redact(text) !== text) throw new Error('secret')
    },
    validate(step) {
      if (store.mode === 'demo') return
      const info = costs.info(step.provider)
      if (step.route === 'subscription') {
        if (!info.subscriptionConnected || (step.model && !info.models.some((m) => m.value === step.model)))
          throw new Error('connection')
      } else if (step.route !== 'api' || !info.enabled || !info.ready) throw new Error('connection')
    },
    async execute({ step, text, session, turnId, signal, evidence }) {
      const application = step.application ? await applySkill(catalog, step, step.application) : undefined
      signal.throwIfAborted()
      const original = application?.body
      if (original) text = original + '\n\n' + text
      if (text.length > 64000 || costs.redact(text) !== text) throw new Error('blocked')
      function finish(body: string, proof = '') {
        evidence((application?.evidence ?? '역할 지침만 적용') + proof)
        return costs.redact(original ? body.replaceAll(original, '[설치 지침 생략]') : body)
      }
      if (store.mode === 'demo') {
        await delay(650, undefined, { signal })
        return finish('Loopbox 모의 응답 · ' + step.role + '\n' + text.split('요청\n').at(-1))
      }
      const adapter = connect(step.provider, step.route)
      const abort = () => {
        void adapter.cancel(turnId).catch(() => {})
        adapter.close()
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        let body = ''
        const input = {
          session: { ...session, thread: null },
          turnId,
          text,
          model: step.model,
          route: step.route,
          permissions: 'conversation' as const
        }
        if (application?.native) {
          const { name, digest } = application.native
          const api = adapter.native
          if (!api?.supports(name, digest, step.model)) throw new Error('skillChanged')
          const result = await invokeNative((request) => api.invoke(input, request), {
            name,
            digest,
            signal,
            turnId
          })
          return finish(result.text, ' · 완료 ' + costs.redact(result.invocationId))
        }
        for await (const frame of adapter.start(input)) {
          if (signal.aborted) throw new Error('cancelled')
          if (frame.kind === 'delta') body += frame.payload.text ?? ''
          else if (frame.kind === 'completed') return finish(body)
          else if (frame.kind !== 'remote') throw new Error('blocked')
        }
        throw new Error('failed')
      } finally {
        signal.removeEventListener('abort', abort)
        adapter.close()
      }
    }
  })
  const suggestions = proposals(store, catalog, runs.validateStep)
  const confirmRun = confirmations(store, catalog, suggestions, runs)
  function documents(spaceId: Id, refs: Id[] = []) {
    if (!Array.isArray(refs) || new Set(refs).size !== refs.length) throw new Error('deny')
    if (!refs.length) return []
    const docs = versions(store).list(spaceId)
    return refs.map((id) => {
      const v = docs.find((d) => d.id === id)
      if (!v) throw new Error('deny')
      return v
    })
  }
  function send(action: Extract<ChatRequest, { kind: 'send' }>) {
    const { id, route, model } = action
    if (!action.text.trim()) throw new Error('input')
    const text = [
      action.text,
      ...documents(action.spaceId, action.refs).map(
        (v) => '[' + v.topic + ' / ' + v.title + ' v' + v.number + ']\n' + v.body
      )
    ].join('\n\n')
    if (text.length > 64000) throw new Error('length')
    if (costs.redact(text) !== text || costs.redact(model) !== model) throw new Error('secret')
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
        if (payload.text) payload = { ...payload, text: costs.redact(payload.text) }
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
        const filter = costs.streamFilter()
        for await (const event of adapter.start({
          session,
          turnId: turn,
          text,
          model,
          route,
          permissions: 'conversation'
        })) {
          if (closed || jobs.get(id) !== job) break
          if (event.kind === 'delta') {
            const safe = filter(event.payload.text ?? '')
            if (safe && !job.emit('delta', { text: safe })) break
            continue
          }
          const tail = filter()
          if (tail && !job.emit('delta', { text: tail })) break
          if (event.kind === 'approval') {
            if (job.approval) throw new Error('approval')
            job.approval = event.payload
          }
          if (!job.emit(event.kind, event.payload)) break
          if (['input', 'failed', 'completed', 'cancelled'].includes(event.kind)) return
        }
        job.emit('failed', { text: '연결이 종료되었습니다.' })
      } catch (error) {
        job.emit('failed', {
          text:
            error instanceof CodexLoginRequired
              ? error.message
              : '응답을 받지 못했습니다. 연결과 사용 한도를 확인하세요.'
        })
      } finally {
        if (jobs.get(id) === job) jobs.delete(id)
        adapter.close()
      }
    }
    void consume()
  }
  function connections() {
    return { codex: costs.info('codex'), claude: costs.info('claude') }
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
    if ('id' in action && runs.locked(action.id) && !['select', 'handoff'].includes(action.kind))
      throw new Error('busy')
    if (action.kind === 'draft' || action.kind === 'send' || action.kind === 'deleteSession')
      suggestions.invalidate(action.id)
    if (['create', 'handoff', 'select', 'billing'].includes(action.kind)) suggestions.invalidate()
    switch (action.kind) {
      case 'probe': {
        if (action.route !== 'subscription') throw new Error('blocked')
        const candidate = connect(action.provider, action.route)
        native.delete(action.provider)
        checks.add(candidate)
        try {
          const info = await candidate.capabilities()
          if (candidate.native) native.set(action.provider, candidate.native.supports)
          costs.report(action.provider, true, info)
        } catch (error) {
          costs.report(action.provider, false, {
            models: [],
            skills: [],
            note:
              error instanceof CodexLoginRequired
                ? error.message
                : '인증 또는 지원 기능을 확인하지 못했습니다. 설치와 로그인 상태를 확인하세요.'
          })
        } finally {
          checks.delete(candidate)
          candidate.close()
        }
        break
      }
      case 'billing':
        if (jobs.size || checks.size || updating || runs.busy()) throw new Error('busy')
        updating = true
        try {
          await costs.update(action.provider, action.change)
        } finally {
          updating = false
        }
        break
      case 'list':
        break
      case 'create':
        repo.create(spaceId, action.provider, costs.redact(action.title), action.role, action.parentId)
        break
      case 'handoff': {
        const source = repo.restore(spaceId).find((s) => s.id === action.id)
        if (
          !source ||
          !handoffTargets(source.provider, store.mode, connections()).some(
            (t) => t.provider === action.provider && t.route === action.route
          )
        )
          throw new Error('provider')
        const text = handoff(source.events, action.refs, action.notes)
        if (costs.redact(text) !== text) throw new Error('input')
        store.transaction(() => {
          const target = repo.create(
            spaceId,
            action.provider,
            (action.provider === 'codex' ? 'Codex' : 'Claude') + ' · ' + source.title.slice(0, 80),
            source.role,
            source.parentId,
            action.route === 'demo' ? null : action.route
          )
          repo.draft(target.id, text, '')
        })
        break
      }
      case 'select':
        repo.select(spaceId, action.id)
        break
      case 'deleteSession':
        if (jobs.has(action.id) || resuming.has(action.id)) throw new Error('busy')
        repo.deleteSession(spaceId, action.id, action.turnId)
        break
      case 'draft':
        documents(spaceId, action.refs)
        repo.draft(action.id, costs.redact(action.text), costs.redact(action.model), action.refs)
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
    return {
      ...repo.snapshot(spaceId),
      connections: connections(),
      activeSpaces: runs.activeSpaces(),
      runRevision
    }
  }
  function close() {
    closed = true
    runs.close()
    for (const job of jobs.values()) job.adapter.close()
    jobs.clear()
    for (const adapter of checks) adapter.close()
  }
  return {
    request,
    runs,
    catalog,
    suggestions,
    confirmRun,
    close,
    busy: () => runs.busy() || updating || jobs.size > 0 || checks.size > 0,
    activeIn: (spaceId: Id) =>
      runs.activeIn(spaceId) || [...jobs.keys()].some((id) => repo.get(id).spaceId === spaceId)
  }
}
