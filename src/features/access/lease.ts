import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import type { Id } from '../../shared/contracts'
import type { Store } from '../../main/storage/open'
import { git, listWorktrees, projectRoot, repository } from '../worktrees/git'

type Status = 'running' | 'unknown' | 'ended'

function processExists(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

export function leases(store: Store) {
  const { db } = store
  function release(token: Id, status: Status) {
    if (status !== 'ended') return false
    return db.prepare('DELETE FROM leases WHERE token=?').run(token).changes === 1
  }
  async function recover(lookup: (runId: Id) => Promise<Status>) {
    for (const row of db.prepare('SELECT runId,token FROM leases').all()) {
      release(String(row.token), await lookup(String(row.runId)))
    }
  }
  // An unknown provider or an interrupted child launch must never unlock on restart.
  function recoverLocal(alive = processExists) {
    return recover(async (runId) => {
      const markdown = /^markdown:([1-9]\d*)$/.exec(runId)
      if (markdown) return alive(Number(markdown[1])) ? 'running' : 'ended'
      const local = /^remove:([1-9]\d*):([1-9]\d*)$/.exec(runId)
      if (!local) return 'unknown'
      return alive(Number(local[1])) || alive(Number(local[2])) ? 'running' : 'ended'
    })
  }
  async function acquireWrite(worktreeId: Id, runId: Id) {
    const row = db.prepare('SELECT * FROM worktrees WHERE id=?').get(worktreeId)
    if (!row || !runId) throw new Error('deny')
    const root = await projectRoot(store, String(row.projectId))
    const path = String(row.path)
    const current = await repository(path)
    if (
      current.root !== path ||
      current.commonDir !== (await repository(root)).commonDir ||
      (await realpath(await git(path, 'rev-parse', '--absolute-git-dir'))) !== row.gitDir
    )
      throw new Error('changed')
    const tree = (await listWorktrees(store, String(row.projectId), root)).find((t) => t.id === worktreeId)
    if (!tree || tree.missing) throw new Error('changed')
    const token = randomUUID()
    store.transaction(() => {
      if (!db.prepare('SELECT 1 FROM spaces WHERE worktreeId=? AND archived=0').get(worktreeId))
        throw new Error('deny')
      if (
        db
          .prepare('SELECT 1 FROM spaces WHERE worktreeId=? AND archived=0 AND branch IS NOT ?')
          .get(worktreeId, tree.branch)
      )
        throw new Error('changed')
      const result = db
        .prepare('INSERT INTO leases VALUES (?,?,?) ON CONFLICT(worktreeId) DO NOTHING')
        .run(worktreeId, runId, token)
      if (!result.changes) throw new Error('busy')
    })
    function setOwner(owner: Id) {
      db.prepare('UPDATE leases SET runId=? WHERE token=?').run(owner, token)
    }
    return { path, setOwner, release: (status: Status) => release(token, status) }
  }
  return { acquireWrite, recover, recoverLocal }
}
