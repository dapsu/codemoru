import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, sep } from 'node:path'
import type { Store } from '../../main/storage/open'
import {
  artifactKinds,
  evidenceKinds,
  evidenceStates,
  type ChangeInput,
  type Design,
  type DesignChange,
  type DesignDraft,
  type DesignView,
  type Evidence,
  type EvidenceInput,
  type Id
} from '../../shared/contracts'
import { versions } from '../artifacts/versions'

// 아무것도 바꾸지 않는 선택은 언제나 있다. 설계서는 이 선택과 변경별 대안의 비용을 함께 보여 준다.
const baseline = { title: '현행 유지', cost: '요청한 변경이 반영되지 않는다', path: '' }
export function buildDesign(refs: Id[], evidence: Evidence[], changes: DesignChange[] = []): Design {
  return {
    inputs: [...refs],
    verified: evidence.filter((e) => e.state === 'verified'),
    unverified: evidence.filter((e) => e.state !== 'verified'),
    changes,
    alternatives: [baseline, ...changes.map((c) => ({ title: c.alternative, cost: c.cost, path: c.path }))]
  }
}
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && !/[\0\r\n]/.test(value)
// 워크트리 안의 상대 경로만 받는다. 환경 파일과 Git 내부는 근거로도 열지 않는다.
function relative(path: string) {
  const parts = path.split('/')
  return (
    !!path &&
    !isAbsolute(path) &&
    !path.includes('\\') &&
    parts.every((p) => p && p !== '.' && p !== '..' && p !== '.git' && !/^\.env(\.|$)/i.test(p))
  )
}
const split = (location: string) => {
  const match = /^(.*?)(?::(\d+))?$/.exec(location)!
  return { path: match[1], line: match[2] ? Number(match[2]) : 0 }
}
function locate(root: string, location: string): Evidence['state'] {
  const { path, line } = split(location)
  try {
    const base = realpathSync(root),
      full = join(base, path)
    const stat = lstatSync(full)
    if (realpathSync(full) !== full || !full.startsWith(base + sep) || !stat.isFile()) return 'missing'
    if (!line) return 'verified'
    if (stat.size > 2000000) return 'missing'
    const lines = readFileSync(full, 'utf8').split('\n')
    return line <= (lines.at(-1) === '' ? lines.length - 1 : lines.length) ? 'verified' : 'missing'
  } catch {
    return 'missing'
  }
}

export function design(store: Store, spaceId: Id) {
  const { db } = store
  const docs = versions(store)
  const space = db
    .prepare(
      `SELECT s.topic,t.path FROM spaces s LEFT JOIN worktrees t ON t.id=s.worktreeId AND t.projectId=s.projectId WHERE s.id=?`
    )
    .get(spaceId)
  if (!space) throw new Error('deny')
  const root = store.mode === 'live' && space.path ? String(space.path) : null
  function view(): DesignView {
    const evidence = db
      .prepare('SELECT * FROM evidence WHERE spaceId=? ORDER BY rowid')
      .all(spaceId)
      .map((row): Evidence => {
        const e = row as unknown as Omit<Evidence, 'state'>
        return { ...e, state: e.kind === 'history' ? 'unchecked' : root ? locate(root, e.location) : 'unlinked' }
      })
    const changes = db
      .prepare('SELECT * FROM design_changes WHERE spaceId=? ORDER BY rowid')
      .all(spaceId)
      .map((row) => ({ ...row, reuse: JSON.parse(String(row.reuse)) as Id[] }) as unknown as DesignChange)
    const row = db.prepare('SELECT * FROM designs WHERE spaceId=?').get(spaceId)
    const docId = row?.docId ? String(row.docId) : null
    return {
      evidence,
      changes,
      docId,
      previewTaskId: row?.previewTaskId ? String(row.previewTaskId) : null,
      draft: { summary: String(row?.summary ?? ''), ui: !!row?.ui },
      result: buildDesign(docId ? docs.latest(docId).refs : [], evidence, changes)
    }
  }
  function owned(table: 'evidence' | 'design_changes', id?: Id) {
    if (id && !db.prepare('SELECT 1 FROM ' + table + ' WHERE id=? AND spaceId=?').get(id, spaceId))
      throw new Error('deny')
    return id ?? randomUUID()
  }
  function saveEvidence(input: EvidenceInput, id?: Id) {
    const { kind } = input
    if (
      !Object.hasOwn(evidenceKinds, kind) ||
      !text(input.location, 1000) ||
      !input.location.trim() ||
      typeof input.note !== 'string' ||
      !input.note.trim() ||
      input.note.length > 4000 ||
      input.note.includes('\0')
    )
      throw new Error('deny')
    const location = input.location.trim()
    if (kind !== 'history' && !relative(split(location).path)) throw new Error('deny')
    const key = owned('evidence', id)
    db.prepare(
      `INSERT INTO evidence VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,location=excluded.location,note=excluded.note`
    ).run(key, spaceId, kind, location, input.note.trim())
    return key
  }
  function saveChange(input: ChangeInput, id?: Id) {
    const { reuse } = input
    if (
      !text(input.path, 1000) ||
      !relative(input.path.trim()) ||
      ![input.summary, input.alternative, input.cost].every((v) => text(v, 2000) && v.trim()) ||
      !Array.isArray(reuse) ||
      new Set(reuse).size !== reuse.length ||
      reuse.some((e) => !db.prepare('SELECT 1 FROM evidence WHERE id=? AND spaceId=?').get(e, spaceId))
    )
      throw new Error('deny')
    const key = owned('design_changes', id)
    db.prepare(
      `INSERT INTO design_changes VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
 path=excluded.path,summary=excluded.summary,reuse=excluded.reuse,alternative=excluded.alternative,cost=excluded.cost`
    ).run(
      key,
      spaceId,
      input.path.trim(),
      input.summary.trim(),
      JSON.stringify(reuse),
      input.alternative.trim(),
      input.cost.trim()
    )
    return key
  }
  function save(draft: DesignDraft, refs: Id[]) {
    const known = docs.list(spaceId)
    const current = view()
    if (
      typeof draft.summary !== 'string' ||
      draft.summary.length > 20000 ||
      draft.summary.includes('\0') ||
      typeof draft.ui !== 'boolean' ||
      !Array.isArray(refs) ||
      new Set(refs).size !== refs.length ||
      refs.some((id) => !known.some((v) => v.id === id && v.docId !== current.docId)) ||
      (!draft.summary.trim() && !refs.length)
    )
      throw new Error('deny')
    const result = buildDesign(refs, current.evidence, current.changes)
    const list = (items: string[]) => (items.length ? items.join('\n') : '없음')
    const cite = (e: Evidence) => '[' + evidenceKinds[e.kind] + '] ' + e.location
    const body = [
      '## 설계 개요\n' + (draft.summary.trim() || '입력 문서를 기준으로 한다.'),
      '## 입력 문서\n' +
        list(
          refs.map((id) => {
            const v = known.find((v) => v.id === id)!
            return '- ' + v.topic + ' / ' + v.title + ' · v' + v.number + ' · ' + artifactKinds[v.kind]
          })
        ),
      '## 변경 파일\n' +
        list(
          result.changes.map((c) => {
            const basis = current.evidence.filter((e) => c.reuse.includes(e.id))
            return (
              '- ' +
              c.path +
              ' — ' +
              c.summary +
              '\n  재사용 근거: ' +
              (basis.length
                ? basis.map((e) => cite(e) + ' (' + evidenceStates[e.state] + ')').join(', ')
                : '재사용 근거 없음 · 새로 작성')
            )
          })
        ),
      '## 대안과 비용\n' +
        list(result.alternatives.map((a) => '- ' + (a.path ? a.path + ': ' : '') + a.title + ' · 비용: ' + a.cost)),
      '## 확인한 근거\n' + list(result.verified.map((e) => '- ' + cite(e) + '\n  ' + e.note)),
      '## 미확인 근거\n' +
        list(result.unverified.map((e) => '- ' + cite(e) + ' · ' + evidenceStates[e.state] + '\n  ' + e.note)),
      '## UI 변경\n' + (draft.ui ? '있음 · 시안 요청을 설계 작업으로 등록' : '없음')
    ].join('\n\n')
    const input = { title: '기능 설계', kind: 'proposal' as const, basis: '', refs }
    const versionId = current.docId
      ? docs.revise(current.docId, body, input)
      : docs.latest(docs.createDocument(spaceId, body, input)).id
    // 시안 자체는 만들지 않는다. UI 변경이 있을 때 요청을 작업 항목으로 한 번만 남긴다.
    let previewTaskId = current.previewTaskId
    if (draft.ui && !previewTaskId) {
      previewTaskId = randomUUID()
      db.prepare('INSERT INTO tasks(id,spaceId,title,stage) VALUES (?,?,?,?)').run(
        previewTaskId,
        spaceId,
        ('시안 제작 · ' + String(space!.topic)).slice(0, 200),
        'design'
      )
    }
    db.prepare(
      `INSERT INTO designs VALUES(?,?,?,?,?) ON CONFLICT(spaceId) DO UPDATE SET
 docId=excluded.docId,summary=excluded.summary,ui=excluded.ui,previewTaskId=excluded.previewTaskId`
    ).run(spaceId, docs.get(versionId).docId, draft.summary, draft.ui ? 1 : 0, previewTaskId)
    return versionId
  }
  return { view, saveEvidence, saveChange, save }
}
