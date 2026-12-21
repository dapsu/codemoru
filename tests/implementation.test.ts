import { expect, test, vi } from 'vitest'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openStore } from '../src/main/storage/open'
import { catalog } from '../src/features/projects/catalog'
import { provision } from '../src/features/worktrees/provision'
import { versions } from '../src/features/artifacts/versions'
import { controller } from '../src/features/sessions/controller'
import { launcher, tasks } from '../src/features/implementation/tasks'
import { loopbox, tempDir } from './temp'

// 앱의 Git 실행은 모두 이 모듈을 지난다. 구현 기록이 읽기 명령만 쓰고 커밋하지 않는지 본다.
const gitArgs = vi.hoisted(() => [] as string[][])
vi.mock('../src/features/worktrees/git', async (original) => {
  const m = await original<typeof import('../src/features/worktrees/git')>()
  return {
    ...m,
    git: (root: string, ...args: string[]) => {
      gitArgs.push(args)
      return m.git(root, ...args)
    },
    runGit: (root: string, args: string[], onSpawn?: (pid: number) => void) => {
      gitArgs.push(args)
      return m.runGit(root, args, onSpawn)
    }
  }
})
const count = (store: ReturnType<typeof openStore>, table: string) =>
  Number(store.db.prepare('SELECT count(*) n FROM ' + table).get()!.n)

test('noFalsePass', async () => {
  const store = openStore('live', tempDir()),
    root = loopbox()
  const projects = catalog(store)
  const projectId = await projects.registerProject(root)
  const linked = await provision(store).createSpace({ mode: 'attach', path: root, topic: '필터', projectId })
  const loose = await provision(store).createSpace({ mode: 'none', topic: '조사', projectId })
  const docs = versions(store)
  const inputVersion = docs.latest(docs.createDocument(linked, '장르 필터 설계', { title: '기능 설계' })).id
  const launch = vi.fn(async () => ({ runId: null, sessions: 0, writes: 0 }))

  // 미연결: 계획만 저장하고 쓰기와 AI 실행이 없다
  const idle = tasks(store, loose, { launch })
  const plan = projects.addTask(loose, '장르 조건 추가', 'implementation')
  const before = readdirSync(root).sort()
  const started = gitArgs.length
  const worktreeMissing = await idle.executeTask(plan, inputVersion, 'single', { provider: 'claude', model: '' })
  expect(worktreeMissing).toMatchObject({ status: 'planned', writes: 0, sessions: 0, runId: null })
  expect(worktreeMissing.writes).toBe(0)
  expect(launch).not.toHaveBeenCalled()
  expect(gitArgs.length).toBe(started)
  const planned = (await idle.view()).items[0].executions[0]
  expect(planned).toMatchObject({ status: 'planned', head: null, files: [] })
  // 코드 상태가 없으면 통과도 실패도 기록할 수 없고, 미실행 사유만 남는다
  const passed = { phase: 'recheck', command: 'pnpm test', exitCode: 0, reason: '' } as const
  await expect(idle.recordCheck(planned.id, passed)).rejects.toThrow()
  await idle.recordCheck(planned.id, { ...passed, exitCode: null, reason: '워크트리 미연결' })
  expect((await idle.view()).items[0].executions[0].checks[0].status).toBe('notRun')

  // 연결: 실행 기록에 코드 상태를 남기고, 실행하지 않은 검사는 통과가 아니다
  const board = tasks(store, linked, { launch })
  const first = projects.addTask(linked, '장르 조건 추가', 'implementation')
  const second = projects.addTask(linked, '목록 연결', 'implementation')
  const other = projects.addTask(linked, '안내 문구', 'implementation')
  board.link(second, [first])
  expect(() => board.link(first, [second])).toThrow()
  expect(() => board.link(first, [plan])).toThrow()
  const result = await board.executeTask(first, inputVersion, 'single')
  expect(result).toMatchObject({ status: 'started', writes: 0, sessions: 0 })
  expect(launch).not.toHaveBeenCalled()
  const execution = result.executionId!
  await expect(board.recordCheck(execution, { ...passed, exitCode: null })).rejects.toThrow()
  await expect(board.recordCheck(execution, { ...passed, command: ' ' })).rejects.toThrow()
  await board.recordCheck(execution, { ...passed, phase: 'reproduce', exitCode: 1 })
  await board.recordCheck(execution, { ...passed, exitCode: null, reason: '의존성 설치 전' })
  let checks = (await board.view()).items[0].executions[0].checks
  const skipped = checks[1]
  expect(skipped.status).toBe('notRun')
  expect(checks[0]).toMatchObject({ status: 'failed', exitCode: 1, current: true, files: [] })

  // 통과 기록은 그때의 코드 상태에만 유효하다. 같은 파일을 다시 고쳐도 지난 기록이 된다
  writeFileSync(join(root, 'README.md'), '변경 1\n')
  await board.recordCheck(execution, passed)
  checks = (await board.view()).items[0].executions[0].checks
  expect(checks[2]).toMatchObject({ status: 'passed', current: true, files: ['README.md'] })
  writeFileSync(join(root, 'README.md'), '변경 2\n')
  const view = await board.view()
  expect(view.items[0].executions[0].checks[2]).toMatchObject({ status: 'passed', current: false })
  expect(view.code?.files).toEqual(['README.md'])

  // 끝나지 않은 선행 작업이 있으면 대기하고, 무관한 작업은 시작한다
  const waiting = await board.executeTask(second, inputVersion, 'single', { provider: 'claude', model: '' })
  expect(waiting).toMatchObject({ status: 'waiting', blocked: [first], executionId: null })
  expect(launch).not.toHaveBeenCalled()
  expect((await board.executeTask(other, inputVersion, 'single')).status).toBe('started')
  projects.toggleTask(first)
  expect((await board.executeTask(second, inputVersion, 'single')).status).toBe('started')

  // 위임은 고른 역할만큼만 넘기고, 방식은 저장하지 않는다
  launch.mockResolvedValueOnce({ runId: null, sessions: 2, writes: 0 })
  const delegated = await board.executeTask(other, inputVersion, 'delegated', {
    provider: 'claude',
    model: '',
    delegated: ['tester', 'quality-review']
  })
  expect(delegated.sessions).toBe(2)
  expect(launch).toHaveBeenLastCalledWith(
    expect.objectContaining({ inputVersion, delegated: ['tester', 'quality-review'] })
  )
  await expect(board.executeTask(other, inputVersion, 'delegated', { provider: 'claude', model: '' })).rejects.toThrow()
  await expect(
    board.executeTask(other, inputVersion, 'single', { provider: 'claude', model: '', delegated: ['tester'] })
  ).rejects.toThrow()
  await expect(board.executeTask(other, 'unknown', 'single')).rejects.toThrow()
  expect(launch).toHaveBeenCalledTimes(1)

  // 산출물 승인은 기록일 뿐이다. 실행 기록도 코드도 바뀌지 않는다
  const executions = count(store, 'executions')
  docs.approve(inputVersion)
  expect(count(store, 'executions')).toBe(executions)
  expect(readdirSync(root).sort()).toEqual(before)
  expect(count(store, 'leases')).toBe(0)

  const used = gitArgs.slice(started).map((a) => a[0])
  expect(used.length).toBeGreaterThan(0)
  expect(used.filter((c) => !['rev-parse', 'status', 'diff'].includes(c))).toEqual([])
  const commitCalls = gitArgs.filter((a) => a.includes('commit')).length
  expect(commitCalls).toBe(0)
  store.close()
})

test('the assistant run stays conversation-only and adds only the chosen sessions', async () => {
  const store = openStore('demo', tempDir())
  const app = controller(store, () => {})
  const docs = versions(store)
  const inputVersion = docs.latest(docs.createDocument('filter', '장르 필터 설계', { title: '기능 설계' })).id
  const launch = launcher(app)
  const request = { spaceId: 'filter', text: '장르 조건 추가', inputVersion, provider: 'claude', model: '' } as const
  const single = await launch({ ...request, delegated: [] })
  expect(single).toMatchObject({ sessions: 0, writes: 0 })
  expect(count(store, 'sessions')).toBe(1)
  const some = await launch({ ...request, delegated: ['tester'] })
  expect(some).toMatchObject({ sessions: 1, writes: 0 })
  expect(count(store, 'sessions')).toBe(3)
  await expect(launch({ ...request, delegated: ['designer'] })).rejects.toThrow()
  expect(count(store, 'sessions')).toBe(3)
  await app.runs.idle()
  const run = app.runs.get(some.runId!)
  expect(run.plan.steps.map((s) => s.permission)).not.toContain('write')
  expect(run.plan.steps.filter((s) => s.mode === 'delegated').map((s) => s.role)).toEqual(['tester'])
  expect(run.plan.refs).toEqual([inputVersion])
  expect(count(store, 'leases')).toBe(0)
  app.close()
  store.close()
})
