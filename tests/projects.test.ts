import { expect, test } from 'vitest'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { openStore } from '../src/main/storage/open'
import { catalog } from '../src/features/projects/catalog'
import { loopbox, tempDir } from './temp'

test('keepsSeparateTargets', async () => {
  const root = loopbox()
  const store = openStore('live', tempDir())
  const api = catalog(store)
  const id = await api.registerProject(root)
  api.createGroup(id, '음악 라이브러리', 'feat/music-library')
  const project = (await store.listProjects())[0]
  const workspace = await api.workspace()
  expect(workspace.groups[0].integrationRef).toBe('feat/music-library')
  expect(project.prTarget).toBe('main')
  expect(workspace.refs.prefix).toBe('feat/')
  expect(workspace.refs.remote).toContain('origin/feat/player')
  expect(workspace.refs.local).toContain('main')
  const other = join(tempDir(), '다른 작업')
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', other, 'feat/player'])
  expect(await api.registerProject(other)).toBe(id)
  await expect(api.registerProject(tempDir())).rejects.toThrow()
  expect(await store.listProjects()).toHaveLength(1)
  expect((await api.workspace()).projectId).toBe(id)
  store.close()
})

test('independent Space and task checks persist separately across switches', async () => {
  const root = tempDir()
  const store = openStore('demo', root)
  const api = catalog(store)
  const before = await api.workspace()
  const independent = before.spaces.find((s) => !s.groupId)!
  expect(independent.topic).toBe('로그인 버그 수정')
  api.select('loopbox', independent.id)
  const task = api.addTask(independent.id, '회귀 테스트', 'review')
  api.toggleTask(task)
  api.select('loopbox', before.spaceId!)
  expect((await api.workspace()).tasks.some((t) => t.id === task)).toBe(false)
  api.select('loopbox', independent.id)
  store.close()
  const reopened = openStore('demo', root)
  expect((await catalog(reopened).workspace()).tasks).toMatchObject([{ done: true, stage: 'review' }])
  await expect(catalog(reopened).registerProject(loopbox())).rejects.toThrow()
  reopened.close()
})

test('registering a linked checkout retains the main repository as the project root', async () => {
  const root = loopbox()
  const linked = join(tempDir(), 'linked')
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', linked, 'feat/player'])
  const store = openStore('live', tempDir())
  await catalog(store).registerProject(linked)
  expect((await store.listProjects())[0].root).toBe(root)
  store.close()
})
