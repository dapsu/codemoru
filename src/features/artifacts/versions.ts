import { randomUUID } from 'node:crypto'
import { basename, join, extname } from 'node:path'
import { constants, copyFileSync, lstatSync } from 'node:fs'
import { artifactKinds, type Version, type Id, type ArtifactInput } from '../../shared/contracts'
import type { Store } from '../../main/storage/open'

export function versions(store: Store) {
  const { db } = store
  function list(spaceId: Id): Version[] {
    const rows = db
      .prepare(
        `SELECT v.*,d.spaceId,s.topic,a.versionId IS NOT NULL AS approved,
 (SELECT json_group_array(source) FROM version_refs WHERE versionId=v.id) AS refs,
 (SELECT json_group_array(json_object('id',id,'name',name)) FROM attachments WHERE versionId=v.id) AS files
 FROM versions v JOIN documents d ON d.id=v.docId JOIN spaces s ON s.id=d.spaceId
 LEFT JOIN approvals a ON a.versionId=v.id
 WHERE s.projectId=(SELECT projectId FROM spaces WHERE id=?) ORDER BY v.rowid DESC`
      )
      .all(spaceId)
    const latest = new Map<Id, Id>()
    const stale = new Set<Id>()
    const items = rows.map((row) => {
      const item = {
        ...row,
        refs: JSON.parse(String(row.refs)),
        files: JSON.parse(String(row.files)),
        approved: !!row.approved,
        stale: false
      } as unknown as Version
      if (!latest.has(item.docId)) latest.set(item.docId, item.id)
      else stale.add(item.id)
      return item
    })
    // A reference can only point to an already persisted version.
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      item.stale = item.refs.some((id) => stale.has(id))
      if (item.stale) stale.add(item.id)
    }
    return items
  }
  function get(id: Id) {
    const row = db
      .prepare('SELECT spaceId FROM documents d JOIN versions v ON d.id=v.docId WHERE v.id=?')
      .get(id)
    const item = row && list(String(row.spaceId)).find((v) => v.id === id)
    if (!item) throw new Error('deny')
    return item
  }
  function latest(docId: Id) {
    const row = db.prepare('SELECT id FROM versions WHERE docId=? ORDER BY number DESC LIMIT 1').get(docId)
    if (!row) throw new Error('deny')
    return get(String(row.id))
  }
  function append(docId: Id, number: number, body: string, input: Partial<ArtifactInput>) {
    const { title = '새 문서', kind = 'proposal', basis = '', refs = [] } = input
    if (
      !title.trim() ||
      title.length > 200 ||
      !Object.hasOwn(artifactKinds, kind) ||
      typeof body !== 'string' ||
      body.length > 1000000 ||
      body.includes('\0') ||
      typeof basis !== 'string' ||
      (kind === 'check' && !basis.trim()) ||
      !Array.isArray(refs)
    )
      throw new Error('deny')
    const id = randomUUID()
    db.prepare('INSERT INTO versions VALUES(?,?,?,?,?,?,?)').run(
      id,
      docId,
      number,
      title.trim(),
      kind,
      basis,
      body
    )
    for (const ref of refs) {
      const result = db
        .prepare(
          `INSERT INTO version_refs
 SELECT ?,v.id FROM versions v JOIN documents d ON d.id=v.docId JOIN spaces s ON s.id=d.spaceId
 WHERE v.id=? AND d.id<>? AND s.projectId=(SELECT projectId FROM spaces JOIN documents ON spaceId=spaces.id WHERE documents.id=?)`
        )
        .run(id, ref, docId, docId)
      if (!result.changes) throw new Error('deny')
    }
    return id
  }
  function createDocument(spaceId: Id, body: string, input: Partial<ArtifactInput> = {}) {
    return store.transaction(() => {
      const docId = randomUUID()
      db.prepare('INSERT INTO documents VALUES(?,?)').run(docId, spaceId)
      append(docId, 1, body, input)
      return docId
    })
  }
  function revise(docId: Id, body: string, input: Partial<ArtifactInput> = {}) {
    return store.transaction(() => {
      const prior = latest(docId)
      return append(docId, prior.number + 1, body, { ...prior, ...input })
    })
  }
  function restore(id: Id) {
    const v = get(id)
    return revise(v.docId, v.body, v)
  }
  function approve(id: Id) {
    db.prepare('INSERT OR IGNORE INTO approvals VALUES(?,?)').run(id, Date.now())
  }
  function file(spaceId: Id, id: Id) {
    const row = db
      .prepare(
        `SELECT name FROM attachments a JOIN versions v ON v.id=a.versionId JOIN documents d ON d.id=v.docId WHERE a.id=? AND d.spaceId=?`
      )
      .get(id, spaceId)
    if (!row) throw new Error('deny')
    return join(store.directory, 'attachments', id + extname(String(row.name)))
  }
  function attach(versionId: Id, source: string) {
    const id = randomUUID()
    const name = basename(source)
    const version = get(versionId)
    if (version.approved) throw new Error('deny')
    if (
      !lstatSync(source).isFile() ||
      !/\.(png|jpe?g|pdf|txt|md|webp)$/i.test(name) ||
      /^\.env\./i.test(name)
    )
      throw new Error('deny')
    store.transaction(() => {
      db.prepare('INSERT INTO attachments VALUES(?,?,?)').run(id, versionId, name)
      copyFileSync(source, file(version.spaceId, id), constants.COPYFILE_EXCL)
    })
    return id
  }
  return { list, get, latest, createDocument, revise, restore, approve, file, attach }
}
