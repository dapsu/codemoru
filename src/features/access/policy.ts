import { realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Store } from '../../main/storage/open'
import type { Id, Space } from '../../shared/contracts'
import { git, runGit, hasEnvironmentFile, listWorktrees, projectRoot } from '../worktrees/git'
import { leases } from './lease'

type Action =
  | { kind: 'read' | 'restricted' }
  | { kind: 'write'; worktreeId: Id | null }
  | { kind: 'remove'; managed: boolean; primary: boolean; dirty: boolean }

export function authorize(action: Action): 'allow' | 'ask' | 'deny' {
  switch (action.kind) {
    case 'read':
      return 'allow'
    case 'write':
      return action.worktreeId ? 'allow' : 'deny'
    case 'restricted':
      return 'ask'
    case 'remove':
      return action.managed && !action.primary && !action.dirty ? 'ask' : 'deny'
    default:
      return 'deny'
  }
}

export function actions(store: Store) {
  const { db } = store
  function lookup(id: Id) {
    const row = db.prepare('SELECT * FROM spaces WHERE id=?').get(id)
    if (!row) throw new Error('deny')
    return row as unknown as Space & { projectId: Id }
  }

  function idle(space: Space) {
    if (space.worktreeId && db.prepare('SELECT 1 FROM leases WHERE worktreeId=?').get(space.worktreeId))
      throw new Error('busy')
  }

  async function archive(id: Id, value: boolean) {
    store.transaction(() => {
      if (typeof value !== 'boolean') throw new Error('deny')
      idle(lookup(id))
      db.prepare('UPDATE spaces SET archived=? WHERE id=?').run(Number(value), id)
    })
  }

  async function detach(id: Id) {
    store.transaction(() => {
      const space = lookup(id)
      idle(space)
      if (!space.worktreeId) throw new Error('deny')
      db.prepare('UPDATE spaces SET worktreeId=NULL,branch=NULL WHERE id=?').run(id)
    })
  }

  async function remove(id: Id, expected: Id) {
    const space = lookup(id)
    if (
      space.archived ||
      space.worktreeId !== expected ||
      authorize({ kind: 'write', worktreeId: space.worktreeId }) !== 'allow'
    )
      throw new Error('deny')
    const lock = await leases(store).acquireWrite(expected, `remove:${process.pid}:${process.pid}`)
    try {
      const root = await projectRoot(store, space.projectId)
      const tree = (await listWorktrees(store, space.projectId, root)).find((t) => t.id === expected)
      const parent = join(await realpath(store.directory), 'worktrees', space.projectId)
      if (
        !tree ||
        !tree.branch ||
        tree.branch !== space.branch ||
        tree.path === root ||
        dirname(tree.path) !== parent
      )
        throw new Error('deny')
      if (db.prepare('SELECT 1 FROM spaces WHERE worktreeId=? AND id<>?').get(expected, id))
        throw new Error('shared')
      const head = await git(tree.path, 'rev-parse', 'HEAD')
      // Git status can hide user edits on skip-worktree and assume-unchanged entries.
      const entries = await git(tree.path, 'ls-files', '-v', '-z')
      const files = entries.split('\0').filter(Boolean)
      const protectedFiles =
        files.some((line) => !line.startsWith('H ')) ||
        hasEnvironmentFile(files.map((line) => line.slice(2)).join('\0'))
      const status = await git(
        tree.path,
        'status',
        '--porcelain=v1',
        '-z',
        '--ignored',
        '--untracked-files=all',
        '--ignore-submodules=none'
      )
      const dirty = !!status || !!protectedFiles
      if (authorize({ kind: 'remove', managed: tree.managed, primary: tree.primary, dirty }) === 'deny')
        throw new Error(dirty ? 'dirty' : 'deny')
      lock.setOwner('starting')
      await runGit(root, ['worktree', 'remove', '--', tree.path], (pid) =>
        lock.setOwner(`remove:${process.pid}:${pid}`)
      )
      store.transaction(() => {
        db.prepare('UPDATE spaces SET worktreeId=NULL,removedHead=? WHERE id=?').run(head, id)
      })
    } finally {
      lock.release('ended')
    }
  }

  async function deleteBranch(id: Id, branch: string) {
    const space = lookup(id)
    if (!branch || space.branch !== branch || space.worktreeId || !space.removedHead || space.archived)
      throw new Error('deny')
    const root = await projectRoot(store, space.projectId)
    if ((await listWorktrees(store, space.projectId, root)).some((t) => t.branch === branch))
      throw new Error('occupied')
    if ((await git(root, 'rev-parse', '--verify', 'refs/heads/' + branch)) !== space.removedHead)
      throw new Error('changed')
    await git(root, 'branch', '-d', '--', branch).catch(() => {
      throw new Error('unmerged')
    })
    db.prepare('UPDATE spaces SET branch=NULL,removedHead=NULL WHERE id=?').run(id)
  }
  return { archive, detach, remove, deleteBranch }
}
