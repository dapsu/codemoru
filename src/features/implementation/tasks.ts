import { createHash, randomUUID } from 'node:crypto'
import type { Store } from '../../main/storage/open'
import {
  checkPhases,
  providerNames,
  type Assistant,
  type CheckInput,
  type CheckRecord,
  type CodeState,
  type Execution,
  type Id,
  type ImplementationView,
  type RunStep,
  type TaskResult,
  type WorkItem
} from '../../shared/contracts'
import { versions } from '../artifacts/versions'
import { prepareRun } from '../runs/proposal'
import type { controller } from '../sessions/controller'
import { git } from '../worktrees/git'

// 워크트리를 읽기만 한다. 변경 내용까지 지문에 넣어 같은 파일을 다시 고친 것도 구분한다.
export async function inspect(root: string): Promise<CodeState> {
  const head = await git(root, 'rev-parse', '--verify', 'HEAD')
  const status = await git(root, 'status', '--porcelain', '-z', '--untracked-files=all')
  const diff = await git(root, 'diff', '--no-ext-diff', '--no-textconv', 'HEAD')
  const files: string[] = []
  const entries = status.split('\0')
  for (let i = 0; i < entries.length; i++) {
    if (!entries[i]) continue
    files.push(entries[i].slice(3))
    // 이름이 바뀐 항목은 다음 칸에 원래 경로가 온다
    if (/[RC]/.test(entries[i].slice(0, 2))) i++
  }
  return {
    head,
    files: files.sort(),
    digest: createHash('sha256').update([head, status, diff].join('\0')).digest('hex')
  }
}
interface LaunchRequest {
  spaceId: Id
  text: string
  inputVersion: Id
  provider: Assistant['provider']
  model: string
  delegated: Id[]
}
type Launch = (request: LaunchRequest) => Promise<Pick<TaskResult, 'runId' | 'sessions' | 'writes'>>
// 채팅과 같은 제안·확인 경로로 대화 전용 실행을 시작한다. 고른 역할만 개별 세션으로 넘긴다.
export function launcher(chats: Pick<ReturnType<typeof controller>, 'suggestions' | 'confirmRun'>, demo = true): Launch {
  return async ({ spaceId, text, inputVersion, provider, model, delegated }) => {
    let proposal = await chats.suggestions.propose({
      spaceId,
      text,
      choice: 'implementation',
      provider,
      model,
      route: demo ? 'demo' : 'subscription',
      refs: [inputVersion]
    })
    try {
      const ids = delegated.map((role) => {
        const step = proposal.plan.steps.find((s) => s.role === role && proposal.eligible.includes(s.id))
        if (!step) throw new Error('deny')
        return step.id
      })
      if (ids.length)
        proposal = chats.suggestions.revise(proposal.id, proposal.revision, prepareRun(proposal, ids))
      if (proposal.issues.length) throw new Error('configuration')
      const writes = proposal.plan.steps.filter((s) => s.permission === 'write').length
      if (writes) throw new Error('deny')
      const runId = await chats.confirmRun(proposal.id, proposal.revision, { spaceId, delegated: ids })
      return { runId, sessions: ids.length, writes }
    } catch (error) {
      chats.suggestions.cancel(proposal.id, proposal.revision)
      throw error
    }
  }
}
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && !/[\0\r\n]/.test(value)
const status = (code: number | null): CheckRecord['status'] =>
  code === null ? 'notRun' : code === 0 ? 'passed' : 'failed'

export function tasks(
  store: Store,
  spaceId: Id,
  deps: { launch?: Launch; inspect?: typeof inspect; now?: () => Date } = {}
) {
  const { db } = store
  const read = deps.inspect ?? inspect
  const now = () => (deps.now?.() ?? new Date()).toISOString()
  const space = db
    .prepare(
      `SELECT t.path FROM spaces s LEFT JOIN worktrees t ON t.id=s.worktreeId AND t.projectId=s.projectId WHERE s.id=?`
    )
    .get(spaceId)
  if (!space) throw new Error('deny')
  const root = store.mode === 'live' && space.path ? String(space.path) : null
  const code = async () => (root ? read(root).catch(() => null) : null)
  function rows() {
    return db
      .prepare("SELECT id,title,done FROM tasks WHERE spaceId=? AND stage='implementation' ORDER BY rowid")
      .all(spaceId)
      .map((r) => ({ id: String(r.id), title: String(r.title), done: !!r.done }))
  }
  function links(known: { id: Id }[]) {
    const map = new Map<Id, Id[]>(known.map((t) => [t.id, []]))
    for (const r of db.prepare('SELECT taskId,dependsOn FROM task_links').all())
      map.get(String(r.taskId))?.push(String(r.dependsOn))
    return map
  }
  async function view(): Promise<ImplementationView> {
    const state = await code()
    const known = rows(),
      depends = links(known)
    const items = known.map((t): WorkItem => {
      const executions = db
        .prepare('SELECT * FROM executions WHERE taskId=? ORDER BY rowid DESC')
        .all(t.id)
        .map((row): Execution => {
          const e = row as unknown as Omit<Execution, 'files' | 'checks'> & { files: string }
          const checks = db
            .prepare('SELECT * FROM checks WHERE executionId=? ORDER BY rowid')
            .all(e.id)
            .map((c): CheckRecord => {
              const check = c as unknown as Omit<CheckRecord, 'files' | 'status' | 'current'> & {
                files: string
                digest: string | null
              }
              const { id, phase, command, exitCode, reason, head, createdAt } = check
              return {
                id,
                phase,
                command,
                exitCode,
                reason,
                head,
                createdAt,
                files: JSON.parse(check.files) as string[],
                status: status(exitCode),
                current: !!state && check.digest === state.digest
              }
            })
          return { ...e, files: JSON.parse(e.files) as string[], checks }
        })
      const needs = depends.get(t.id) ?? []
      return {
        ...t,
        depends: needs,
        blocked: needs.filter((id) => !known.find((k) => k.id === id)?.done),
        executions
      }
    })
    return { linked: !!root, code: state, items }
  }
  function link(taskId: Id, depends: Id[]) {
    const known = rows()
    if (
      !Array.isArray(depends) ||
      new Set(depends).size !== depends.length ||
      [taskId, ...depends].some((id) => !known.some((t) => t.id === id)) ||
      depends.includes(taskId)
    )
      throw new Error('deny')
    const graph = links(known)
    graph.set(taskId, depends)
    // 선행 작업을 따라가다 자기 자신으로 돌아오면 순환이다
    const seen = new Set<Id>(),
      queue = [...depends]
    while (queue.length) {
      const id = queue.pop()!
      if (id === taskId) throw new Error('cycle')
      if (seen.has(id)) continue
      seen.add(id)
      queue.push(...(graph.get(id) ?? []))
    }
    store.transaction(() => {
      db.prepare('DELETE FROM task_links WHERE taskId=?').run(taskId)
      for (const id of depends) db.prepare('INSERT INTO task_links VALUES(?,?)').run(taskId, id)
    })
  }
  async function executeTask(
    taskId: Id,
    inputVersion: Id,
    mode: RunStep['mode'],
    assistant?: Assistant
  ): Promise<TaskResult> {
    const item = (await view()).items.find((t) => t.id === taskId)
    const delegated = assistant?.delegated ?? []
    if (
      !item ||
      db.prepare('SELECT 1 FROM spaces WHERE id=? AND archived=1').get(spaceId) ||
      !versions(store)
        .list(spaceId)
        .some((v) => v.id === inputVersion) ||
      !['single', 'delegated'].includes(mode) ||
      (assistant &&
        (!Object.hasOwn(providerNames, assistant.provider) ||
          !text(assistant.model, 120) ||
          !Array.isArray(delegated) ||
          new Set(delegated).size !== delegated.length)) ||
      (mode === 'delegated') !== delegated.length > 0
    )
      throw new Error('deny')
    const none = { executionId: null, runId: null, sessions: 0, writes: 0, blocked: item.blocked }
    if (item.blocked.length) return { ...none, status: 'waiting' }
    // 워크트리가 없으면 계획만 남긴다. AI 실행도 코드 상태 기록도 시작하지 않는다
    const state = root ? await read(root).catch(() => null) : null
    if (root && !state) throw new Error('unavailable')
    const started =
      state && assistant
        ? await (deps.launch ?? (() => Promise.reject(new Error('deny'))))({
            spaceId,
            text: item.title,
            inputVersion,
            provider: assistant.provider,
            model: assistant.model,
            delegated
          })
        : { runId: null, sessions: 0, writes: 0 }
    const executionId = randomUUID()
    db.prepare('INSERT INTO executions VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      executionId,
      taskId,
      inputVersion,
      mode,
      state ? 'started' : 'planned',
      started.runId,
      started.sessions,
      state?.head ?? null,
      JSON.stringify(state?.files ?? []),
      now()
    )
    return { ...none, ...started, executionId, status: state ? 'started' : 'planned' }
  }
  // 앱은 검사를 실행하지 않는다. 사용자가 돌린 결과를 그때의 코드 상태에 묶어 기록한다.
  async function recordCheck(executionId: Id, input: CheckInput) {
    const { phase, exitCode } = input
    const owner = db
      .prepare(
        "SELECT e.status FROM executions e JOIN tasks t ON t.id=e.taskId WHERE e.id=? AND t.spaceId=? AND t.stage='implementation'"
      )
      .get(executionId, spaceId)
    const ran = exitCode !== null
    if (
      !owner ||
      !Object.hasOwn(checkPhases, phase) ||
      !text(input.command, 1000) ||
      !text(input.reason, 2000) ||
      (ran ? !Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255 || !input.command.trim() : !input.reason.trim())
    )
      throw new Error('deny')
    const state = await code()
    // 코드 상태를 읽을 수 없으면 실행했다고 기록하지 않는다
    if (ran && (!state || owner.status !== 'started')) throw new Error('unavailable')
    const id = randomUUID()
    db.prepare('INSERT INTO checks VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      id,
      executionId,
      phase,
      input.command.trim(),
      exitCode,
      input.reason.trim(),
      state?.head ?? null,
      JSON.stringify(state?.files ?? []),
      state?.digest ?? null,
      now()
    )
    return id
  }
  return { view, link, executeTask, recordCheck }
}
