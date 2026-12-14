import { test, expect } from 'vitest'
import { existsSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loopbox, tempDir } from './temp'
import { openStore } from '../src/main/storage/open'
import { catalog } from '../src/features/projects/catalog'
import { provision } from '../src/features/worktrees/provision'
import { authorize, actions } from '../src/features/access/policy'
import { leases } from '../src/features/access/lease'

async function setup() {
  const home = tempDir()
  const store = openStore('live', home)
  const root = loopbox()
  const projectId = await catalog(store).registerProject(root)
  const input = { projectId, topic: '트랙 필터' }
  const api = provision(store)
  const id = await api.createSpace({ ...input, mode: 'new', base: 'main', branch: 'feat/track' })
  const view = await catalog(store).workspace()
  const tree = view.worktrees.find((t) => t.managed)!
  return { root, store, home, api, input, id, path: tree.path, treeId: tree.id!, access: actions(store) }
}

test('oneWriterPerRealPath', async () => {
  const { store, path, home, treeId, id, api, input, access } = await setup()
  const alias = join(tempDir(), '링크')
  symlinkSync(path, alias)
  await api.createSpace({ ...input, mode: 'attach', path: alias })
  const secondStore = openStore('live', home)
  const aliasTree = (await catalog(secondStore).workspace()).spaces[1].worktreeId!
  const first = await leases(store).acquireWrite(treeId, 'run-1')
  await expect(leases(secondStore).acquireWrite(aliasTree, 'run-2')).rejects.toThrow('busy')
  expect(authorize({ kind: 'read' })).toBe('allow')
  await expect(access.detach(id)).rejects.toThrow('busy')
  expect(first.release('running')).toBe(false)
  store.close()
  const locks = leases(secondStore)
  await locks.recover(async () => 'unknown')
  await expect(locks.acquireWrite(aliasTree, 'run-3')).rejects.toThrow('busy')
  await locks.recover(async (run) => (run === 'run-1' ? 'ended' : 'unknown'))
  const next = await locks.acquireWrite(treeId, 'run-4')
  expect(next.release('ended')).toBe(true)
  await expect(actions(secondStore).remove(id, treeId)).rejects.toThrow('shared')
  secondStore.close()
})

test('archive and detach keep files and tasks, original checkout is never removable', async () => {
  const { store, root, id, path, api, input, access, treeId } = await setup()
  catalog(store).addTask(id, '검토', 'review')
  await access.archive(id, true)
  expect(existsSync(join(path, 'README.md'))).toBe(true)
  expect((await catalog(store).workspace()).spaces[0].archived).toBe(1)
  await access.archive(id, false)
  expect((await catalog(store).workspace()).tasks[0].title).toBe('검토')
  await access.detach(id)
  expect(existsSync(path)).toBe(true)
  expect(authorize({ kind: 'write', worktreeId: null })).toBe('deny')
  await expect(leases(store).acquireWrite(treeId, 'run')).rejects.toThrow('deny')
  await api.attach(id, root)
  const orig = (await catalog(store).workspace()).spaces[0]
  await expect(access.remove(id, orig.worktreeId!)).rejects.toThrow('deny')
  await access.detach(id)
  expect(existsSync(join(root, 'README.md'))).toBe(true)
  await api.createSpace({ ...input, mode: 'none' })
  expect(authorize({ kind: 'restricted' })).toBe('ask')
  store.close()
})

test.each(['tracked', 'untracked', 'ignored'])('dirtyRemoval refuses %s files', async (kind) => {
  const { store, id, path, root, access, treeId } = await setup()
  if (kind === 'ignored') writeFileSync(join(root, '.git/info/exclude'), 'cache.txt\n')
  const file = join(path, kind === 'tracked' ? 'README.md' : 'cache.txt')
  writeFileSync(file, 'keep')
  await expect(access.remove(id, treeId)).rejects.toThrow('dirty')
  expect(readFileSync(file, 'utf8')).toBe('keep')
  expect((await catalog(store).workspace()).spaces[0].worktreeId).toBe(treeId)
  store.close()
})

test('clean removal and merged branch deletion require separate targets', async () => {
  const { store, id, path, access, treeId } = await setup()
  await expect(access.remove(id, 'other')).rejects.toThrow()
  await access.remove(id, treeId)
  expect(existsSync(path)).toBe(false)
  const view = await catalog(store).workspace()
  expect(view.spaces[0].worktreeId).toBeNull()
  expect(view.refs.local).toContain('feat/track')
  await expect(access.deleteBranch(id, 'main')).rejects.toThrow()
  await access.deleteBranch(id, 'feat/track')
  expect((await catalog(store).workspace()).refs.local).not.toContain('feat/track')
  store.close()
})

test('skip-worktree or assumed-unchanged files cannot be silently removed', async () => {
  const { store, id, path, treeId, access } = await setup()
  const { execFileSync } = await import('node:child_process')
  execFileSync('git', ['-C', path, 'update-index', '--assume-unchanged', 'README.md'])
  writeFileSync(join(path, 'README.md'), 'keep changes')
  await expect(access.remove(id, treeId)).rejects.toThrow('dirty')
  expect(readFileSync(join(path, 'README.md'), 'utf8')).toBe('keep changes')
  store.close()
})

test('local startup checks old owner before unlocking and leaves unknown runs alone', async () => {
  const { home, store, treeId } = await setup()
  await leases(store).acquireWrite(treeId, 'remove:123456:123457')
  store.close()
  const restored = openStore('live', home)
  const api = leases(restored)
  await api.recoverLocal((pid) => pid === 123457)
  await expect(api.acquireWrite(treeId, 'other')).rejects.toThrow('busy')
  await api.recoverLocal(() => false)
  await api.acquireWrite(treeId, 'future-provider-run')
  await api.recoverLocal(() => false)
  await expect(api.acquireWrite(treeId, 'another')).rejects.toThrow('busy')
  restored.close()
})

test('a branch change outside the app is visible and blocks the old write target', async () => {
  const { store, treeId, path } = await setup()
  const { execFileSync } = await import('node:child_process')
  execFileSync('git', ['-C', path, 'switch', '--quiet', '-c', 'feat/another'])
  expect((await catalog(store).workspace()).spaces[0].connection).toBe('changed')
  await expect(leases(store).acquireWrite(treeId, 'run')).rejects.toThrow('changed')
  store.close()
})
