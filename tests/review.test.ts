import { expect, test, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openStore } from '../src/main/storage/open'
import { catalog } from '../src/features/projects/catalog'
import { provision } from '../src/features/worktrees/provision'
import { versions } from '../src/features/artifacts/versions'
import { tasks } from '../src/features/implementation/tasks'
import { snapshot } from '../src/features/review/snapshot'
import { reviewRoles, reviews } from '../src/features/review/findings'
import { loopbox, tempDir } from './temp'

// 앱의 Git 실행은 모두 이 모듈을 지난다. 리뷰가 읽기 명령만 쓰는지 본다.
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

async function setup() {
  const store = openStore('live', tempDir()),
    root = loopbox()
  const run = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=Loopbox', '-c', 'user.email=loopbox@example.test', ...args])
  run('checkout', '-q', '-b', 'feat/filter')
  writeFileSync(join(root, 'filter.ts'), 'export const genre = 1\n')
  writeFileSync(join(root, 'cert.pem'), 'loopbox-test-key-1')
  run('add', 'filter.ts', 'cert.pem')
  run('commit', '-q', '-m', 'filter')
  const projects = catalog(store)
  const projectId = await projects.registerProject(root)
  const spaceId = await provision(store).createSpace({ mode: 'attach', path: root, topic: '필터', projectId })
  const loose = await provision(store).createSpace({ mode: 'none', topic: '조사', projectId })
  return { store, root, run, spaceId, loose }
}

test('invalidateOldReview', async () => {
  const { store, root, run, spaceId, loose } = await setup()
  const { captureScope } = snapshot(store)
  const started = gitArgs.length
  const before = await captureScope(spaceId, 'main')
  expect(before.files).toEqual(['filter.ts'])
  expect(before.base).not.toBe(before.head)
  // 추적 중인 민감 파일은 바뀌어도 읽지 않는다. 확인하지 않은 범위로만 남는다
  expect(before.skipped).toEqual([{ path: 'cert.pem', reason: '민감 파일 제외' }])
  writeFileSync(join(root, 'cert.pem'), 'loopbox-test-key-2')
  expect((await captureScope(spaceId, 'main')).digest).toBe(before.digest)
  const board = reviews(store, spaceId)
  const first = await board.start('main', [])
  expect((await board.view()).stale).toBe(false)

  // 커밋 없이 작업 파일만 바뀌어도 이전 리뷰는 갱신이 필요하다
  writeFileSync(join(root, 'filter.ts'), 'export const genre = 2\n')
  const after = await captureScope(spaceId, 'main')
  const review = await board.view()
  expect(before.head).toBe(after.head)
  expect(before.digest).not.toBe(after.digest)
  expect(review.stale).toBe(true)
  expect(review.state).toBe('changed')

  // 인덱스에 올리는 것도 다른 상태다
  run('add', 'filter.ts')
  const staged = await captureScope(spaceId, 'main')
  expect(staged.digest).not.toBe(after.digest)

  // 미추적 파일은 고른 것만 내용을 읽는다. 민감 파일과 고르지 않은 파일은 확인하지 않은 범위로 남는다
  writeFileSync(join(root, 'note.ts'), 'a')
  writeFileSync(join(root, 'draft.ts'), 'a')
  writeFileSync(join(root, '.env'), 'TOKEN=loopbox-test')
  const picked = await captureScope(spaceId, 'main', ['note.ts'])
  expect(picked.untracked).toEqual(['note.ts'])
  expect(picked.skipped).toEqual([
    { path: '.env', reason: '민감 파일 제외' },
    { path: 'cert.pem', reason: '민감 파일 제외' },
    { path: 'draft.ts', reason: '선택하지 않음' }
  ])
  writeFileSync(join(root, 'draft.ts'), 'b')
  writeFileSync(join(root, '.env'), 'TOKEN=other')
  expect((await captureScope(spaceId, 'main', ['note.ts'])).digest).toBe(picked.digest)
  writeFileSync(join(root, 'note.ts'), 'b')
  expect((await captureScope(spaceId, 'main', ['note.ts'])).digest).not.toBe(picked.digest)
  await expect(captureScope(spaceId, 'main', ['.env'])).rejects.toThrow()
  await expect(captureScope(spaceId, 'main', ['missing.ts'])).rejects.toThrow()
  await expect(captureScope(spaceId, '--all')).rejects.toThrow()
  await expect(captureScope(spaceId, 'no-such-branch')).rejects.toThrow()
  await expect(captureScope(loose, 'main')).rejects.toThrow()
  expect((await reviews(store, loose).view()).linked).toBe(false)

  expect(first).toBeTruthy()
  const used = gitArgs.slice(started).map((a) => a[0])
  expect(used.filter((c) => !['rev-parse', 'merge-base', 'diff', 'status', 'for-each-ref'].includes(c))).toEqual([])
  expect(JSON.stringify(store.db.prepare('SELECT * FROM reviews').all())).not.toContain('loopbox-test')
  store.close()
})

test('a fix request is a linked task that is never started for the user', async () => {
  const { store, root, spaceId } = await setup()
  const board = reviews(store, spaceId)
  // 구현 단계의 실행 기록이 없어도 리뷰를 시작한다
  expect(count(store, 'executions')).toBe(0)
  const first = await board.start('main', [])
  const input = { category: 'spec', severity: 'major', location: 'filter.ts:1', evidence: '기본 선택이 전체가 아니다' } as const
  const finding = board.saveFinding(first, input)
  const noise = board.saveFinding(first, { ...input, category: 'quality', severity: 'minor', evidence: '이름' })
  expect(() => board.saveFinding(first, { ...input, evidence: ' ' })).toThrow()
  expect(() => board.saveFinding(first, { ...input, location: '../x.ts' })).toThrow()
  expect(() => board.exclude(noise, ' ')).toThrow()
  board.exclude(noise, '이번 범위 밖')
  expect(() => board.resolve(finding)).toThrow()

  const taskId = board.requestFix(finding)
  expect(() => board.requestFix(finding)).toThrow()
  expect(() => board.requestFix(noise)).toThrow()
  expect(count(store, 'executions') + count(store, 'sessions') + count(store, 'runs')).toBe(0)
  const item = (await tasks(store, spaceId).view()).items.find((t) => t.id === taskId)
  expect(item).toMatchObject({ title: '수정 · filter.ts:1 · 기본 선택이 전체가 아니다', executions: [] })
  let view = await board.view()
  expect(view.reviews[0].findings.map((f) => [f.status, f.taskId, f.reason])).toEqual([
    ['fixRequested', taskId, ''],
    ['excluded', null, '이번 범위 밖']
  ])

  // 보고서는 그 코드 상태의 검사 결과로 저장된다
  const docs = versions(store)
  const report = docs.get(board.saveReport(first))
  expect(report).toMatchObject({ kind: 'check', title: '리뷰 보고서' })
  expect(report.basis).toContain(view.reviews[0].head.slice(0, 7))
  expect(report.body).toContain('[중요] filter.ts:1 · 수정 요청')
  expect(report.body).toContain('이번 범위 밖')

  // 수정 뒤 재검토해야 해결로 기록할 수 있고, 지난 리뷰에는 지적을 더할 수 없다
  writeFileSync(join(root, 'filter.ts'), 'export const genre = 0\n')
  expect((await board.view()).stale).toBe(true)
  const second = await board.start('main', [])
  expect(() => board.saveFinding(first, input)).toThrow()
  board.resolve(finding)
  view = await board.view()
  expect(view.reviews.map((r) => r.id)).toEqual([second, first])
  expect(view.reviews[0].previousId).toBe(first)
  expect(view.reviews[1].findings[0]).toMatchObject({ status: 'resolved', resolvedIn: second })
  expect(view.stale).toBe(false)
  expect(count(store, 'executions') + count(store, 'sessions')).toBe(0)
  store.close()
})

test('extra review roles follow the changed files and explicit choices', () => {
  const roles = (files: string[], flags = {}) => reviewRoles(files, flags).map((r) => r.role)
  expect(roles(['src/filter.ts'])).toEqual(['spec-review', 'quality-review'])
  expect(roles(['src/List.vue', 'tests/filter.test.ts'])).toEqual([
    'spec-review',
    'quality-review',
    'ui-review',
    'tester'
  ])
  expect(roles(['src/filter.ts'], { performance: true, security: true })).toEqual([
    'spec-review',
    'quality-review',
    'performance-review',
    'security-review'
  ])
})
