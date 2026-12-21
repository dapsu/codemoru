import { expect, test, vi } from 'vitest'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openStore } from '../src/main/storage/open'
import { catalog } from '../src/features/projects/catalog'
import { provision } from '../src/features/worktrees/provision'
import { versions } from '../src/features/artifacts/versions'
import { buildDesign, design } from '../src/features/design/evidence'
import { recommend } from '../src/features/agents/recommend'
import { loopbox, tempDir } from './temp'

// 앱의 Git 실행은 모두 이 모듈을 지난다. 설계 기록과 승인이 Git을 부르지 않는지 센다.
const gitCalls = vi.hoisted(() => ({ n: 0 }))
vi.mock('../src/features/worktrees/git', async (original) => {
  const m = await original<typeof import('../src/features/worktrees/git')>()
  const counted = <T extends (...args: never[]) => unknown>(fn: T) =>
    ((...args: Parameters<T>) => {
      gitCalls.n++
      return fn(...args)
    }) as T
  return {
    ...m,
    git: counted(m.git),
    runGit: counted(m.runGit),
    repository: counted(m.repository),
    references: counted(m.references),
    projectRoot: counted(m.projectRoot),
    listWorktrees: counted(m.listWorktrees)
  }
})

const count = (store: ReturnType<typeof openStore>, table: string) =>
  Number(store.db.prepare('SELECT count(*) n FROM ' + table).get()!.n)

test('existingDesignIsEnough', () => {
  const store = openStore('demo', tempDir())
  const docs = versions(store)
  const importedVersion = docs.latest(
    docs.createDocument('filter', '장르 탭을 목록 상단에 둔다.', { title: '기존 설계서' })
  ).id
  const result = buildDesign([importedVersion], [])
  expect(result.inputs).toContain(importedVersion)
  expect(result.alternatives.length).toBeGreaterThan(0)

  // 분석서도 워크트리도 없이 가져온 문서만으로 설계서를 저장한다
  const d = design(store, 'filter')
  const tasks = count(store, 'tasks')
  const id = d.saveEvidence({ kind: 'similar', location: 'src/tracks/list.ts', note: '목록 행 구조' })
  expect(d.view().evidence[0].state).toBe('unlinked')
  const saved = docs.get(d.save({ summary: '', ui: false }, [importedVersion]))
  expect(saved).toMatchObject({ number: 1, kind: 'proposal', refs: [importedVersion] })
  expect(saved.body.split('## 미확인 근거')[1]).toContain('src/tracks/list.ts · 워크트리 미연결')
  expect(saved.body.split('## 확인한 근거')[1].split('##')[0]).not.toContain('src/tracks/list.ts')
  expect(count(store, 'tasks')).toBe(tasks)
  expect(() => d.save({ summary: ' ', ui: false }, [])).toThrow()
  expect(() => d.save({ summary: '설계', ui: false }, ['unknown'])).toThrow()
  expect(() => design(store, 'stats').saveEvidence({ kind: 'similar', location: 'a.ts', note: 'x' }, id)).toThrow()
  expect(design(store, 'stats').view().evidence).toEqual([])

  // 승인은 기록일 뿐 실행이나 세션을 만들지 않는다
  docs.approve(saved.id)
  expect(docs.get(saved.id).approved).toBe(true)
  expect(count(store, 'runs') + count(store, 'sessions') + count(store, 'run_requests')).toBe(0)
  expect(gitCalls.n).toBe(0)
  store.close()
})

test('designer and reviewer are separate and a preview role needs a UI change', () => {
  expect(recommend('design', false, []).map((c) => c.role)).toEqual(['designer', 'spec-review'])
  expect(recommend('design', true, []).map((c) => c.role)).toEqual(['designer', 'ui-preview', 'spec-review'])
})

test('evidence is verified only against the linked worktree', async () => {
  const profile = tempDir()
  const store = openStore('live', profile),
    root = loopbox()
  const projectId = await catalog(store).registerProject(root)
  const spaceId = await provision(store).createSpace({ mode: 'attach', path: root, topic: '필터', projectId })
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'filter.ts'), 'export const a = 1\nexport const b = 2\n')
  const outside = join(tempDir(), 'secret.ts')
  writeFileSync(outside, 'x')
  symlinkSync(outside, join(root, 'src', 'link.ts'))
  const d = design(store, spaceId)
  const gitBefore = gitCalls.n
  expect(gitBefore).toBeGreaterThan(0)
  function state(location: string, kind: 'similar' | 'history' = 'similar') {
    const id = d.saveEvidence({ kind, location, note: '근거' })
    return d.view().evidence.find((e) => e.id === id)?.state
  }
  const found = d.saveEvidence({ kind: 'utility', location: 'src/filter.ts:2', note: '필터 유틸' })
  expect(d.view().evidence[0].state).toBe('verified')
  expect(state('README.md')).toBe('verified')
  expect(state('src/filter.ts:9')).toBe('missing')
  expect(state('src/none.ts')).toBe('missing')
  expect(state('src/link.ts')).toBe('missing')
  expect(state('src')).toBe('missing')
  expect(state('3f2a91c', 'history')).toBe('unchecked')
  for (const location of ['../outside.ts', '/etc/hosts', '.env', 'config/.env.local', '.git/config', ' '])
    expect(() => d.saveEvidence({ kind: 'similar', location, note: '근거' })).toThrow()

  expect(() =>
    d.saveChange({ path: 'src/filter.ts', summary: '장르 조건 추가', reuse: [found], alternative: '', cost: '' })
  ).toThrow()
  expect(() =>
    d.saveChange({ path: 'src/a.ts', summary: '추가', reuse: ['unknown'], alternative: '새로 작성', cost: '중복' })
  ).toThrow()
  const change = d.saveChange({
    path: 'src/filter.ts',
    summary: '장르 조건 추가',
    reuse: [found],
    alternative: '목록 컴포넌트에서 직접 거르기',
    cost: '정렬 로직이 두 곳으로 나뉜다'
  })
  d.saveChange({ path: 'src/genre.ts', summary: '장르 목록', reuse: [], alternative: '상수 직접 기입', cost: '중복' })
  expect(d.view().result.alternatives.map((a) => a.path)).toEqual(['', 'src/filter.ts', 'src/genre.ts'])

  const docs = versions(store)
  const tasks = count(store, 'tasks')
  const first = docs.get(d.save({ summary: '장르 필터', ui: true }, []))
  expect(first.body).toContain('[공용 유틸·호출부] src/filter.ts:2 (확인함)')
  expect(first.body).toContain('재사용 근거 없음 · 새로 작성')
  expect(first.body).toContain('목록 컴포넌트에서 직접 거르기 · 비용: 정렬 로직이 두 곳으로 나뉜다')
  expect(first.body.split('## 확인한 근거')[1].split('##')[0]).not.toContain('3f2a91c')
  expect(first.body).toContain('3f2a91c · 앱이 확인하지 않음')
  expect(count(store, 'tasks')).toBe(tasks + 1)
  expect(store.db.prepare('SELECT title,stage FROM tasks WHERE id=?').get(d.view().previewTaskId)).toEqual({
    title: '시안 제작 · 필터',
    stage: 'design'
  })

  // 파일이 사라지면 같은 근거가 다음 버전에서 미확인이 되고 시안 요청은 다시 만들지 않는다
  d.saveChange({ path: 'src/filter.ts', summary: '장르와 정렬', reuse: [found], alternative: '직접 거르기', cost: '중복' }, change)
  writeFileSync(join(root, 'src', 'filter.ts'), 'export const a = 1\n')
  const second = docs.get(d.save({ summary: '장르 필터', ui: true }, []))
  expect(second.number).toBe(2)
  expect(second.body).toContain('[공용 유틸·호출부] src/filter.ts:2 (위치 없음)')
  expect(count(store, 'tasks')).toBe(tasks + 1)
  docs.approve(second.id)
  expect(count(store, 'runs') + count(store, 'sessions')).toBe(0)
  expect(gitCalls.n).toBe(gitBefore)
  store.close()

  const reopened = openStore('live', profile)
  const view = design(reopened, spaceId).view()
  expect(view).toMatchObject({ docId: first.docId, draft: { summary: '장르 필터', ui: true } })
  expect(view.changes.map((c) => c.summary)).toEqual(['장르와 정렬', '장르 목록'])
  reopened.close()
})
