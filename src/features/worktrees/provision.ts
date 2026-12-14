import { randomUUID } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { Store } from '../../main/storage/open'
import type { Id, SpaceInput } from '../../shared/contracts'
import { catalog, label } from '../projects/catalog'
import { git, hasEnvironmentFile, listWorktrees, projectRoot, references, repository } from './git'

type Creation = Extract<SpaceInput, { mode: 'new' | 'existing' }>

export function provision(store: Store) {
  const { db } = store

  async function inspect(projectId: Id, path: string) {
    const root = await projectRoot(store, projectId)
    const resolved = await realpath(path)
    const tree = (await listWorktrees(store, projectId, root)).find((t) => t.path === resolved)
    if (!tree) throw new Error('unavailable')
    const check = await repository(resolved)
    if (check.root !== resolved || check.commonDir !== (await repository(root)).commonDir)
      throw new Error('unavailable')
    const gitDir = await realpath(await git(resolved, 'rev-parse', '--absolute-git-dir'))
    return { ...tree, gitDir }
  }

  function register(projectId: Id, tree: Awaited<ReturnType<typeof inspect>>, managed: boolean) {
    const id = tree.id ?? randomUUID()
    if (tree.id) {
      if (!db.prepare('SELECT 1 FROM worktrees WHERE id=? AND gitDir=?').get(id, tree.gitDir))
        throw new Error('changed')
    } else {
      db.prepare('INSERT INTO worktrees VALUES (?,?,?,?,?)').run(
        id,
        projectId,
        tree.path,
        Number(managed),
        tree.gitDir
      )
    }
    return id
  }

  async function attach(spaceId: Id, path: string) {
    const row = db
      .prepare('SELECT projectId FROM spaces WHERE id=? AND archived=0 AND worktreeId IS NULL')
      .get(spaceId)
    if (!row) throw new Error('unavailable')
    const projectId = String(row.projectId)
    const tree = await inspect(projectId, path)
    store.transaction(() => {
      const id = register(projectId, tree, false)
      db.prepare('UPDATE spaces SET worktreeId=?,branch=?,removedHead=NULL WHERE id=?').run(
        id,
        tree.branch,
        spaceId
      )
    })
  }

  async function prepare(input: Creation) {
    const { projectId, branch } = input
    const root = await projectRoot(store, projectId)
    if (label(branch) !== branch || branch.startsWith('-') || branch === 'HEAD') throw new Error('branch')
    await git(root, 'check-ref-format', 'refs/heads/' + branch).catch(() => {
      throw new Error('branch')
    })
    const existing = db
      .prepare('SELECT path,input FROM pending WHERE projectId=? AND branch=?')
      .get(projectId, branch)
    const occupied = (await listWorktrees(store, projectId, root)).find((t) => t.branch === branch)
    if (existing && existing.input !== JSON.stringify(input)) throw new Error('pending')
    if (occupied) {
      if (existing?.path === occupied.path) return inspect(projectId, occupied.path)
      throw new Error('occupied')
    }
    const refs = await references(root)
    const args: string[] = []
    let ref = branch
    if (input.mode === 'new') {
      if (!existing && refs.local.includes(branch)) throw new Error('exists')
      if (refs.local.includes(input.base)) ref = 'refs/heads/' + input.base
      else if (refs.remote.includes(input.base)) ref = 'refs/remotes/' + input.base
      else throw new Error('base')
      if (existing && refs.local.includes(branch)) {
        const head = await git(root, 'rev-parse', '--verify', 'refs/heads/' + branch)
        if (head !== (await git(root, 'rev-parse', '--verify', ref))) throw new Error('changed')
        ref = branch
      } else args.push('-b', branch)
    } else if (!refs.local.includes(branch)) throw new Error('branch')
    const source = args.length ? ref : 'refs/heads/' + branch
    const tracked = await git(root, 'ls-tree', '-r', '--name-only', '-z', source)
    if (hasEnvironmentFile(tracked)) throw new Error('environment')
    const folder = join(await realpath(store.directory), 'worktrees', projectId)
    const path = existing ? String(existing.path) : join(folder, randomUUID())
    if (!existing)
      db.prepare('INSERT INTO pending VALUES (?,?,?,?)').run(projectId, branch, path, JSON.stringify(input))
    await mkdir(folder, { recursive: true })
    if ((await realpath(folder)) !== folder) throw new Error('unavailable')
    await git(root, 'worktree', 'add', ...args, '--', path, ref)
    const tree = await inspect(projectId, path)
    if (tree.branch !== branch) throw new Error('changed')
    return tree
  }

  async function createSpace(request: SpaceInput) {
    const { projectId, groupId } = request
    const topic = label(request.topic)
    if (!db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw new Error('invalid')
    if (
      groupId != null &&
      !db.prepare('SELECT 1 FROM groups WHERE projectId=? AND id=?').get(projectId, groupId)
    )
      throw new Error('invalid')
    const common = { projectId, groupId, topic }
    let tree: Awaited<ReturnType<typeof inspect>> | undefined
    let managed = false
    switch (request.mode) {
      case 'none':
        break
      case 'attach':
        tree = await inspect(projectId, request.path)
        break
      case 'new':
      case 'existing':
        tree = await prepare(
          request.mode === 'new'
            ? { ...common, mode: 'new', branch: request.branch, base: request.base }
            : { ...common, mode: 'existing', branch: request.branch }
        )
        managed = true
        break
      default:
        throw new Error('invalid')
    }
    return store.transaction(() => {
      const id = randomUUID()
      const worktreeId = tree ? register(projectId, tree, managed) : null
      db.prepare('INSERT INTO spaces(id,projectId,topic,groupId,branch,worktreeId) VALUES (?,?,?,?,?,?)').run(
        id,
        projectId,
        topic,
        groupId ?? null,
        tree?.branch ?? null,
        worktreeId
      )
      if (managed) db.prepare('DELETE FROM pending WHERE projectId=? AND path=?').run(projectId, tree!.path)
      catalog(store).select(projectId, id)
      return id
    })
  }
  return { createSpace, attach, inspect }
}
