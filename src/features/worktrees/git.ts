import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { Store } from '../../main/storage/open'
import type { Worktree, Refs } from '../../shared/contracts'

const execute = promisify(execFile)

export function git(root: string, ...args: string[]) {
  return runGit(root, args)
}

export function hasEnvironmentFile(paths: string) {
  return paths.split('\0').some((path) => /(^|\/)\.env(\.|$)/i.test(path))
}

export async function runGit(root: string, args: string[], onSpawn?: (pid: number) => void) {
  const request = execute(
    'git',
    ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'C',
        GIT_TERMINAL_PROMPT: '0',
        GIT_OPTIONAL_LOCKS: '0'
      }
    }
  )
  if (request.child.pid) onSpawn?.(request.child.pid)
  const { stdout } = await request
  return stdout.replace(/\n$/, '')
}

export async function repository(path: string) {
  const root = await realpath(await git(path, 'rev-parse', '--show-toplevel'))
  const commonDir = await realpath(await git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
  return { root, commonDir }
}

export async function references(root: string): Promise<Refs> {
  const names = (
    await git(
      root,
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname)',
      'refs/heads',
      'refs/remotes'
    )
  ).split('\n')
  const local = names.filter((n) => n.startsWith('refs/heads/')).map((n) => n.slice(11))
  const remote = names
    .filter((n) => n.startsWith('refs/remotes/') && !n.endsWith('/HEAD'))
    .map((n) => n.slice(13))
  const merges = await git(root, 'log', '--all', '--merges', '-30', '--format=%s')
  const counts = new Map<string, number>()
  const candidates = [
    ...local.slice(0, 30),
    ...remote.slice(0, 30).map((n) => n.slice(n.indexOf('/') + 1)),
    ...Array.from(merges.matchAll(/(?:'|from [^/\s]+\/)([\w.-]+\/)/g), (m) => m[1])
  ]
  for (const name of candidates) {
    const prefix = name.match(/^[\w.-]+\//)?.[0]
    if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
  }
  return { local, remote, prefix: [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '' }
}

export async function projectRoot(store: Store, id: string) {
  const project = store.db.prepare('SELECT root,commonDir FROM projects WHERE id=?').get(id)
  if (store.mode !== 'live' || !project?.root) throw new Error('unavailable')
  const { root, commonDir } = await repository(String(project.root))
  if (commonDir !== project.commonDir || root !== project.root) throw new Error('unavailable')
  return root
}

export async function listWorktrees(store: Store, projectId: string, root: string): Promise<Worktree[]> {
  const output = await git(root, 'worktree', 'list', '--porcelain', '-z')
  const records = output.split('\0\0').filter(Boolean)
  return Promise.all(
    records.map(async (record, index) => {
      const fields = record.split('\0')
      const raw = fields[0].slice('worktree '.length)
      const resolved = await realpath(raw).catch(() => null)
      const path = resolved ?? raw
      const branch =
        fields.find((f) => f.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length) ?? null
      const row = store.db
        .prepare('SELECT id,managed FROM worktrees WHERE projectId=? AND path=?')
        .get(projectId, path)
      return {
        path,
        branch,
        missing: !resolved,
        primary: index === 0,
        managed: !!row?.managed,
        id: row ? String(row.id) : undefined
      }
    })
  )
}
