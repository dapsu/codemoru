import { randomUUID } from 'node:crypto'
import type { Store } from '../../main/storage/open'
import type { Id, RunRecord, RunPlan, RunTask, RunStep, Session, EventKind } from '../../shared/contracts'
import { sessions, active } from '../sessions/events'
import { leases } from '../access/lease'
import { validatePlan, prompt } from './context'

export interface Execution {
  step: RunStep
  revision: number
  session: Omit<Session, 'events'>
  turnId: Id
  text: string
  signal: AbortSignal
  allowDelegation: false
  evidence: (value: string) => void
  path?: string
}
interface Executor {
  execute(input: Execution): Promise<string>
  checkText?(text: string): void
  validate?(step: RunStep): void
  canWrite?: boolean
  notify?(): void
}
const pending = (t: RunTask) => t.status === 'running' || t.status === 'queued'
export function scheduler(store: Store, executor: Executor) {
  const { db } = store,
    repo = sessions(store)
  const records = new Map<Id, RunRecord>(),
    running = new Map<Id, AbortController>()
  const jobs = new Set<Promise<void>>(),
    writers = new Set<Id>()
  let closed = false
  function save(run: RunRecord) {
    db.prepare('INSERT INTO runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot').run(
      run.id,
      run.plan.spaceId,
      JSON.stringify(run)
    )
  }
  for (const row of db.prepare('SELECT snapshot FROM runs ORDER BY rowid').all()) {
    const run: RunRecord = JSON.parse(String(row.snapshot))
    records.set(run.id, run)
    if (run.tasks.some(pending)) {
      for (const t of run.tasks) if (pending(t)) t.status = 'interrupted'
      save(run)
    }
  }
  function list(spaceId: Id) {
    return [...records.values()].filter((r) => r.plan.spaceId === spaceId).reverse()
  }
  function get(id: Id) {
    const r = records.get(id)
    if (!r) throw new Error('deny')
    return r
  }
  function find(taskId: Id) {
    for (const run of records.values()) {
      const task = run.tasks.find((t) => t.id === taskId)
      if (task) return { run, task }
    }
    throw new Error('deny')
  }
  function activeSpaces() {
    const ids = new Set<Id>()
    for (const run of records.values())
      if (run.tasks.some((t) => pending(t) || running.has(t.id))) ids.add(run.plan.spaceId)
    return [...ids]
  }
  function activeIn(spaceId: Id) {
    return list(spaceId).some((r) => r.tasks.some((t) => pending(t) || running.has(t.id)))
  }
  function locked(id: Id) {
    return [...records.values()].some(
      (run) =>
        (run.leadId === id || run.tasks.some((t) => t.sessionId === id)) &&
        run.tasks.some((t) => pending(t) || running.has(t.id))
    )
  }
  function record(sessionId: Id, turnId: Id, kind: EventKind, text = '', seq = 1) {
    repo.record({ sessionId, turnId, eventId: randomUUID(), seq, kind, payload: { text } })
  }
  function summarize(run: RunRecord) {
    run.summary = run.tasks
      .filter((t) => t.status === 'completed')
      .map((t) => t.role.name + ' · r' + t.revision + '\n' + t.result)
      .join('\n\n')
  }
  function publish(run: RunRecord) {
    summarize(run)
    if (run.summary && run.tasks.some((t) => t.step.mode === 'delegated')) {
      const lead = repo.get(run.leadId)
      const turn = repo.begin(lead.id, '개별 작업 결과 종합', lead.route!, lead.model, true)
      record(lead.id, turn, 'delta', run.summary)
      record(lead.id, turn, 'completed', '', 2)
    }
  }
  async function perform(run: RunRecord, t: RunTask, controller: AbortController) {
    const revision = t.revision,
      step = t.step,
      sessionId = t.sessionId
    let lock: Awaited<ReturnType<ReturnType<typeof leases>['acquireWrite']>> | undefined
    let turn: Id | undefined
    let evidence: string | undefined
    let result = ''
    let status: 'completed' | 'failed' | 'cancelled' = 'failed'
    try {
      if (step.permission === 'write') {
        lock = await leases(store).acquireWrite(run.treeId!, t.id)
        if (
          !db
            .prepare('SELECT 1 FROM spaces WHERE id=? AND worktreeId=? AND archived=0')
            .get(run.plan.spaceId, run.treeId)
        )
          throw new Error('changed')
      }
      if (closed || controller.signal.aborted || revision !== t.revision) return
      executor.validate?.(step)
      const text = prompt(store, run, t)
      executor.checkText?.(text)
      const session = repo.get(sessionId)
      turn = repo.begin(sessionId, text, step.route, step.model, true)
      executor.notify?.()
      result = await executor.execute({
        step,
        session,
        turnId: turn,
        text,
        revision,
        signal: controller.signal,
        allowDelegation: false,
        evidence: (value) => {
          evidence = value
        },
        path: lock?.path
      })
      status = 'completed'
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      result =
        code === 'unverified'
          ? '제공사 호출 완료 근거가 없습니다.'
          : code === 'skillChanged'
            ? '설치본 또는 권한이 변경되어 적용을 차단했습니다.'
            : '실행할 수 없습니다. 연결과 권한, 입력 길이를 확인하세요.'
    } finally {
      if (!closed) {
        lock?.release('ended')
        if (revision !== t.revision) {
          const prior = t.history.find((h) => h.revision === revision)
          if (prior) {
            prior.result = result
            prior.status = status
            prior.evidence = evidence
          }
          if (turn) record(sessionId, turn, 'cancelled', '이전 지시 · 기록만 보존')
        } else {
          if (controller.signal.aborted) {
            status = 'cancelled'
            result = ''
          }
          t.status = status
          t.evidence = status === 'completed' ? evidence : status === 'cancelled' ? '실행 취소' : result
          t.result = result
          if (turn) {
            if (status === 'completed') record(sessionId, turn, 'delta', result)
            record(sessionId, turn, status, status === 'failed' ? result : '', 2)
          }
        }
      }
    }
  }
  function launch(run: RunRecord, t: RunTask) {
    const controller = new AbortController()
    running.set(t.id, controller)
    if (t.step.permission === 'write') writers.add(run.treeId!)
    t.status = 'running'
    save(run)
    const job = perform(run, t, controller).finally(() => {
      running.delete(t.id)
      if (t.step.permission === 'write') writers.delete(run.treeId!)
      jobs.delete(job)
      if (closed) return
      summarize(run)
      pump()
      if (!run.tasks.some((task) => pending(task) || running.has(task.id))) publish(run)
      save(run)
      executor.notify?.()
    })
    jobs.add(job)
  }
  function pump() {
    if (closed) return
    for (const run of records.values()) {
      let changed = false
      for (const task of run.tasks) {
        if (task.status !== 'queued' || running.has(task.id)) continue
        const deps = run.tasks.filter((d) => task.step.depends.includes(d.step.id))
        if (deps.some((d) => !pending(d) && d.status !== 'completed')) {
          task.status = 'cancelled'
          task.evidence = '선행 작업 미완료'
          changed = true
          continue
        }
        if (deps.some((d) => d.status !== 'completed')) continue
        if (run.tasks.some((t) => t.sessionId === task.sessionId && running.has(t.id))) continue
        if (task.step.permission === 'write' && writers.has(run.treeId!)) continue
        launch(run, task)
      }
      if (changed) {
        save(run)
        pump()
        return
      }
    }
  }
  async function startRun(input: RunPlan, onCreate?: (id: Id) => void): Promise<Id> {
    if (closed) throw new Error('deny')
    executor.checkText?.(JSON.stringify(input))
    const plan = structuredClone(input)
    const { roles, treeId, lead } = validatePlan(store, plan, executor.canWrite, !!onCreate)
    for (const s of plan.steps) executor.validate?.(s)
    const run = store.transaction(() => {
      const leadId = repo.create(
        plan.spaceId,
        lead.provider,
        '실행 · ' + lead.text.slice(0, 45),
        'lead',
        null,
        lead.route
      ).id
      const tasks = plan.steps.map((step, i): RunTask => {
        const { role, skill } = roles[i]
        const sessionId =
          step.mode === 'delegated'
            ? repo.create(plan.spaceId, step.provider, role.name, 'child', leadId, step.route).id
            : leadId
        return {
          id: randomUUID(),
          step,
          role,
          procedure: skill?.instructions ?? '',
          sessionId,
          revision: 1,
          text: step.text,
          status: 'queued',
          result: '',
          history: []
        }
      })
      repo.select(plan.spaceId, plan.sourceId ?? leadId)
      const data = { id: randomUUID(), plan, leadId, tasks, treeId, summary: '' }
      for (const t of tasks) {
        const text = prompt(store, data, t)
        if (text.length > 64000) throw new Error('length')
        executor.checkText?.(text)
      }
      save(data)
      onCreate?.(data.id)
      return data
    })
    records.set(run.id, run)
    pump()
    executor.notify?.()
    return run.id
  }
  function redirect(taskId: Id, text: string) {
    const { task, run } = find(taskId)
    if (
      closed ||
      !text.trim() ||
      text.length > 12000 ||
      !db.prepare('SELECT 1 FROM spaces WHERE id=? AND archived=0').get(run.plan.spaceId)
    )
      throw new Error('deny')
    for (const sessionId of new Set([run.leadId, task.sessionId])) {
      const session = repo.get(sessionId)
      const assigned = run.tasks.some((t) => t.sessionId === sessionId && running.has(t.id))
      if (active(session.status) && !assigned) throw new Error('busy')
      if (session.status === 'interrupted') throw new Error('interrupted')
    }
    const nextText = prompt(store, run, { ...task, text })
    if (nextText.length > 64000) throw new Error('length')
    executor.checkText?.(nextText)
    executor.validate?.(task.step)
    executor.checkText?.(text)
    const affected = new Set([task.step.id])
    for (let i = 0; i < run.tasks.length; i++)
      for (const next of run.tasks) {
        if (next.step.depends.some((d) => affected.has(d))) affected.add(next.step.id)
      }
    for (const t of run.tasks) {
      if (!affected.has(t.step.id)) continue
      if (t !== task && t.status === 'queued') continue
      const { revision, text: old, result, status } = t
      t.history.push({ revision, text: old, result, status, evidence: t.evidence })
      t.evidence = undefined
      t.revision++
      t.status = t === task ? 'queued' : 'cancelled'
      t.result = ''
    }
    task.text = text
    summarize(run)
    save(run)
    pump()
    executor.notify?.()
    return task.revision
  }
  function cancel(id: Id) {
    const run = get(id)
    for (const t of run.tasks) {
      if (t.status === 'queued') t.status = 'cancelled'
      running.get(t.id)?.abort()
    }
    save(run)
    executor.notify?.()
  }
  function close() {
    closed = true
    for (const c of running.values()) c.abort()
  }
  async function idle() {
    while (jobs.size) await Promise.all([...jobs])
  }
  return {
    validateStep: executor.validate,
    startRun,
    redirect,
    get,
    list,
    find,
    activeSpaces,
    activeIn,
    locked,
    close,
    idle,
    cancel,
    busy: () => jobs.size > 0
  }
}
