import { test, expect } from 'vitest'
import { join } from 'node:path'
import { symlinkSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { openStore } from '../src/main/storage/open'
import { catalog } from '../src/features/projects/catalog'
import { provision } from '../src/features/worktrees/provision'
import { loopbox, tempDir } from './temp'

test('fourModes', async () => {
  const home = tempDir()
  const root = loopbox()
  const store = openStore('live', home)
  const projectId = await catalog(store).registerProject(root)
  const { createSpace, attach } = provision(store)
  const groupId = catalog(store).createGroup(projectId, '음악')
  const alias = join(tempDir(), '링크 경로')
  symlinkSync(root, alias)
  const input = { projectId, topic: '트랙 필터', groupId }
  const none = await createSpace({ ...input, mode: 'none' })
  expect(existsSync(join(store.directory, 'worktrees'))).toBe(false)
  expect((await catalog(store).workspace()).spaces[0].worktreeId).toBeNull()
  const original = await createSpace({ ...input, mode: 'attach', path: root })
  await attach(none, alias)
  const created = await createSpace({ ...input, mode: 'new', base: 'main', branch: 'feat/필터' })
  execFileSync('git', ['-C', root, 'branch', 'feat/music', 'main'])
  await createSpace({ ...input, mode: 'existing', branch: 'feat/music' })
  const view = await catalog(store).workspace()
  const find = (id: string) => view.spaces.find((s) => s.id === id)!
  expect(find(none).worktreeId).toBeTruthy()
  expect(find(none).worktreeId).toBe(find(original).worktreeId)
  expect(find(created).branch).toBe('feat/필터')
  expect(view.worktrees.map((t) => t.branch).sort()).toEqual(['feat/music', 'feat/필터', 'main'])
  expect(view.worktrees.filter((t) => t.managed)).toHaveLength(2)
  expect(view.spaces).toHaveLength(4)
  await expect(createSpace({ ...input, mode: 'existing', branch: 'main' })).rejects.toThrow('occupied')
  await expect(createSpace({ ...input, mode: 'attach', path: loopbox() })).rejects.toThrow()
  await expect(createSpace({ ...input, mode: 'new', base: 'main', branch: '--detach' })).rejects.toThrow()
  await expect(
    createSpace({ ...input, mode: 'new', base: 'main', branch: 'feat/no', groupId: 'invalid' })
  ).rejects.toThrow()
  expect((await catalog(store).workspace()).refs.local).not.toContain('feat/no')
  store.close()
  const reopened = openStore('live', home)
  const restored = await catalog(reopened).workspace()
  expect(restored.spaceId).toBe(view.spaceId)
  expect(restored.spaces).toEqual(view.spaces)
  expect(restored.worktrees).toEqual(view.worktrees)
  reopened.close()
})

test('retry after Git succeeds but final Space insert fails reuses one worktree', async () => {
  const home = tempDir()
  const root = loopbox()
  const store = openStore('live', home)
  const projectId = await catalog(store).registerProject(root)
  const input = { projectId, topic: '필터', mode: 'new', base: 'origin/main', branch: 'feat/track' } as const
  store.db.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON spaces BEGIN SELECT RAISE(ABORT,'interrupted'); END"
  )
  await expect(provision(store).createSpace(input)).rejects.toThrow('interrupted')
  store.db.exec('DROP TRIGGER interrupt')
  store.close()
  const reopened = openStore('live', home)
  expect((await catalog(reopened).workspace()).pending).toHaveLength(1)
  await provision(reopened).createSpace(input)
  const view = await catalog(reopened).workspace()
  expect(view.pending).toHaveLength(0)
  expect(view.worktrees).toHaveLength(2)
  expect(view.spaces).toHaveLength(1)
  reopened.close()
})

test('an interrupted request with only its branch created resumes on the same base', async () => {
  const root = loopbox()
  const store = openStore('live', tempDir())
  const projectId = await catalog(store).registerProject(root)
  const input = { projectId, topic: '기존 분기', mode: 'new', branch: 'feat/new', base: 'main' } as const
  const { realpathSync, mkdirSync } = await import('node:fs')
  const folder = join(realpathSync(store.directory), 'worktrees', projectId)
  mkdirSync(folder, { recursive: true })
  store.db
    .prepare('INSERT INTO pending VALUES(?,?,?,?)')
    .run(projectId, input.branch, join(folder, 'recover'), JSON.stringify(input))
  execFileSync('git', ['-C', root, 'branch', input.branch, 'main'])
  await provision(store).createSpace(input)
  const view = await catalog(store).workspace()
  expect(view.pending).toHaveLength(0)
  expect(view.worktrees.find((t) => t.branch === input.branch)?.path).toBe(join(folder, 'recover'))
  store.close()
})

test('checkout guard recognizes nested environment files without rejecting unrelated paths', async () => {
  const { hasEnvironmentFile } = await import('../src/features/worktrees/git')
  expect(hasEnvironmentFile('a/b/.env.test\0README.md\0')).toBe(true)
  expect(hasEnvironmentFile('.env\0')).toBe(true)
  expect(hasEnvironmentFile('app/.environment\0README.md\0')).toBe(false)
})

test('a vanished external checkout requires reconnect and keeps the Space', async () => {
  const store = openStore('live', tempDir())
  const root = loopbox()
  const projectId = await catalog(store).registerProject(root)
  const path = join(tempDir(), '임시')
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', path, 'feat/player'])
  const api = provision(store)
  await api.createSpace({ projectId, topic: '음악', mode: 'attach', path })
  const { renameSync } = await import('node:fs')
  renameSync(path, path + ' 이동')
  const view = await catalog(store).workspace()
  expect(view.spaces[0].connection).toBe('missing')
  expect(view.worktrees.some((t) => t.path === path)).toBe(false)
  store.close()
})
