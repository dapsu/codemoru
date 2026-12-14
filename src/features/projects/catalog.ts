import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { Store } from '../../main/storage/open'
import { stages, type Id, type Stage, type Workspace, type Refs } from '../../shared/contracts'
import { git, references, repository, listWorktrees } from '../worktrees/git'

export function label(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\x00-\x1F]/.test(value))
    throw new Error('invalid')
  return value.trim()
}

export function catalog(store: Store) {
  const { db } = store
  function select(projectId: Id, spaceId?: Id) {
    const space =
      spaceId ??
      db.prepare('SELECT id FROM spaces WHERE projectId=? AND archived=0 LIMIT 1').get(projectId)?.id ??
      null
    if (space && !db.prepare('SELECT 1 FROM spaces WHERE projectId=? AND id=?').get(projectId, space))
      throw new Error('invalid')
    db.prepare('UPDATE selection SET projectId=?, spaceId=?').run(projectId, space)
  }

  async function registerProject(path: string) {
    if (store.mode !== 'live') throw new Error('demo')
    const { root: checkout, commonDir } = await repository(path)
    const first = (await git(checkout, 'worktree', 'list', '--porcelain', '-z'))
      .split('\0')[0]
      .slice('worktree '.length)
    const primary = await repository(first).catch(() => null)
    const root = primary?.commonDir === commonDir ? primary.root : checkout
    const existing = db.prepare('SELECT id FROM projects WHERE commonDir=?').get(commonDir)
    const id = existing ? String(existing.id) : randomUUID()
    const target = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => null)
    const prTarget = target?.replace(/^origin\//, '') ?? null
    store.transaction(() => {
      db.prepare(
        `INSERT INTO projects VALUES (?,?,?,?,?) ON CONFLICT(commonDir)
        DO UPDATE SET root=excluded.root, prTarget=excluded.prTarget`
      ).run(id, basename(root), root, commonDir, prTarget)
      select(id)
    })
    return id
  }

  function createGroup(projectId: Id, name: string, integrationRef?: string) {
    const id = randomUUID()
    db.prepare('INSERT INTO groups VALUES (?,?,?,?)').run(
      id,
      projectId,
      label(name),
      integrationRef ? label(integrationRef) : null
    )
    return id
  }

  function addTask(spaceId: Id, title: string, stage: Stage) {
    if (!Object.hasOwn(stages, stage)) throw new Error('invalid')
    const id = randomUUID()
    db.prepare('INSERT INTO tasks(id,spaceId,title,stage) VALUES (?,?,?,?)').run(
      id,
      spaceId,
      label(title),
      stage
    )
    return id
  }

  async function workspace(): Promise<Workspace> {
    const projects = await store.listProjects()
    const { projectId, spaceId } = db.prepare('SELECT projectId,spaceId FROM selection').get() as Pick<
      Workspace,
      'projectId' | 'spaceId'
    >
    const project = projects.find((p) => p.id === projectId)
    let refs: Refs = { local: [], remote: [], prefix: '' }
    let offline = false
    let worktrees: Workspace['worktrees'] = []
    const pending = db
      .prepare('SELECT input FROM pending WHERE projectId=?')
      .all(projectId)
      .map((row) => JSON.parse(String(row.input)))
    if (project?.root) {
      try {
        const current = await repository(project.root)
        if (
          !db.prepare('SELECT 1 FROM projects WHERE id=? AND commonDir=?').get(project.id, current.commonDir)
        )
          throw new Error()
        refs = await references(project.root)
        worktrees = (await listWorktrees(store, project.id, project.root)).filter((t) => !t.missing)
      } catch {
        offline = true
      }
    }
    const groups = db
      .prepare('SELECT id,name,integrationRef FROM groups WHERE projectId=?')
      .all(projectId) as unknown as Workspace['groups']
    const spaces = db
      .prepare('SELECT * FROM spaces WHERE projectId=?')
      .all(projectId) as unknown as Workspace['spaces']
    for (const space of spaces) {
      const tree = worktrees.find((t) => t.id === space.worktreeId)
      space.connection = !space.worktreeId
        ? 'none'
        : !tree
          ? 'missing'
          : tree.branch !== space.branch
            ? 'changed'
            : 'connected'
    }
    const tasks = db
      .prepare('SELECT id,title,stage,done FROM tasks WHERE spaceId=?')
      .all(spaceId)
      .map((t) => ({ ...t, done: !!t.done })) as Workspace['tasks']
    return {
      mode: store.mode,
      projects,
      projectId,
      groups,
      spaces,
      spaceId,
      tasks,
      refs,
      offline,
      worktrees,
      pending
    }
  }

  function toggleTask(id: Id) {
    db.prepare('UPDATE tasks SET done=1-done WHERE id=?').run(id)
  }
  return { registerProject, createGroup, addTask, toggleTask, workspace, select }
}
