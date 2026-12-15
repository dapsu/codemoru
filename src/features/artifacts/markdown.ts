import { createHash, randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import {
  readFileSync,
  lstatSync,
  realpathSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { versions } from './versions'
import type { Store } from '../../main/storage/open'
import type { Id, MarkdownInfo, SyncAction, SyncPreview, SyncState } from '../../shared/contracts'
import { leases } from '../access/lease'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export function compareSync(base: string, app: string, disk: string | null): SyncState {
  if (disk === null) return 'missing'
  if (app === disk) return 'same'
  if (app === base) return 'import'
  return disk === base ? 'export' : 'conflict'
}
function valid(name: string) {
  return basename(name) === name && !name.startsWith('.') && /^[^/\\\0\r\n]+\.md$/i.test(name)
}
export function readMarkdown(path: string) {
  const stat = lstatSync(path)
  if (!valid(basename(path)) || !stat.isFile() || stat.nlink !== 1 || stat.size > 1000000)
    throw new Error('deny')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path))
  if (text.includes('\0')) throw new Error('deny')
  return text
}

export function markdown(store: Store, spaceId: Id) {
  const { db } = store,
    docs = versions(store)
  const space = db
    .prepare(
      `SELECT s.projectId,t.id,t.path,coalesce(f.folder,'.docs') folder FROM spaces s
 JOIN worktrees t ON t.id=s.worktreeId AND s.projectId=t.projectId LEFT JOIN markdown_folders f ON f.projectId=s.projectId
 WHERE s.id=? AND s.archived=0`
    )
    .get(spaceId)
  if (!space || store.mode !== 'live') throw new Error('deny')
  const treeId = String(space.id),
    root = String(space.path)
  let folder = String(space.folder)
  function directory() {
    const path = join(root, folder)
    if (!['.docs', 'docs'].includes(folder) || realpathSync(path) !== path || !lstatSync(path).isDirectory())
      throw new Error('changed')
    return path
  }
  function info(): MarkdownInfo {
    const links = Object.fromEntries(
      db
        .prepare('SELECT docId,name FROM markdown_links WHERE treeId=? AND folder=?')
        .all(treeId, folder)
        .map((r) => [r.docId, r.name])
    )
    const names = readdirSync(directory(), { withFileTypes: true })
      .filter((e) => e.isFile() && valid(e.name))
      .map((e) => e.name)
      .sort()
    return { links, names, folder }
  }
  function configure(value: string) {
    folder = value
    const result = info()
    db.prepare('INSERT OR REPLACE INTO markdown_folders VALUES (?,?)').run(space!.projectId, folder)
    return result
  }
  function preview(name: string, docId?: Id): SyncPreview {
    if (!valid(name)) throw new Error('deny')
    const dir = directory(),
      path = join(dir, name)
    const version = docId ? docs.latest(docId) : undefined
    if (version && version.spaceId !== spaceId) throw new Error('deny')
    const link = db
      .prepare('SELECT * FROM markdown_links WHERE treeId=? AND folder=? AND name=?')
      .get(treeId, folder, name)
    if (link && link.docId !== docId) throw new Error('linked')
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (file && realpathSync(path) !== path) throw new Error('changed')
    const disk = file ? readMarkdown(path) : null
    const app = version?.body ?? ''
    const state = compareSync(String(link?.base ?? ''), hash(app), disk === null ? null : hash(disk))
    const stamp = hash(JSON.stringify([treeId, path, version?.id, link?.base, file?.ino, file?.dev, disk]))
    let copyName = name.slice(0, -3) + '-copy.md'
    for (let i = 2; lstatSync(join(dir, copyName), { throwIfNoEntry: false }); i++)
      copyName = name.slice(0, -3) + '-copy-' + i + '.md'
    return { name, folder, docId, disk, app, state, stamp, linked: !!link, copyName }
  }
  async function apply(expected: SyncPreview, action: SyncAction, merged?: string) {
    const write = ['export', 'merge', 'copy'].includes(action)
    const lock = write ? await leases(store).acquireWrite(treeId, 'markdown:' + process.pid) : undefined
    try {
      const check = () => {
        if (
          !db.prepare('SELECT 1 FROM spaces WHERE id=? AND worktreeId=? AND archived=0').get(spaceId, treeId)
        )
          throw new Error('changed')
        const now = preview(expected.name, expected.docId)
        if (now.stamp !== expected.stamp || now.copyName !== expected.copyName) throw new Error('changed')
        return now
      }
      const p = check()
      let id = p.docId
      let body = p.app
      if (action === 'import' && p.disk !== null && (!id || p.state === 'import')) {
        body = p.disk
        if (id) docs.revise(id, body)
        else id = docs.createDocument(spaceId, body, { title: p.name.slice(0, -3) })
      } else if (action === 'link' && id && p.state === 'same') {
        // Equal content establishes a new common base without a file write.
      } else if (id && lock && lock.path === root) {
        if (action !== 'merge' && Buffer.byteLength(body) > 1000000) throw new Error('length')
        const dir = directory(),
          path = join(dir, p.name)
        if (action === 'copy' || (action === 'export' && p.state === 'missing' && !p.linked)) {
          const target = action === 'copy' ? p.copyName : p.name
          check()
          writeFileSync(join(dir, target), body, { flag: 'wx' })
          if (action === 'copy') return id
        } else {
          if (
            action === 'merge' &&
            p.state === 'conflict' &&
            typeof merged === 'string' &&
            merged.trim() &&
            !merged.includes('\0') &&
            Buffer.byteLength(merged) <= 1000000
          )
            body = merged
          else if (action !== 'export' || p.state !== 'export') throw new Error('deny')
          const tmp = join(dir, '.codemoru-' + randomUUID())
          writeFileSync(tmp, body, { flag: 'wx', mode: lstatSync(path).mode & 0o777 })
          try {
            check()
            renameSync(tmp, path)
          } catch (error) {
            if (directory() === dir) unlinkSync(tmp)
            throw error
          }
          if (action === 'merge') docs.revise(id, body)
        }
      } else throw new Error('deny')
      db.prepare(
        `INSERT INTO markdown_links VALUES(?,?,?,?,?) ON CONFLICT(docId) DO UPDATE SET treeId=excluded.treeId,folder=excluded.folder,name=excluded.name,base=excluded.base`
      ).run(id, treeId, folder, p.name, hash(body))
      return id
    } finally {
      lock?.release('ended')
    }
  }
  return { preview, apply, info, configure }
}
