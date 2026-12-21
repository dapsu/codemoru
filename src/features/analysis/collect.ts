import { randomUUID } from 'node:crypto'
import type { Store } from '../../main/storage/open'
import {
  sourceAreas,
  sourceStatuses,
  type Analysis,
  type AnalysisDraft,
  type AnalysisQuestion,
  type AnalysisView,
  type Finding,
  type Id,
  type Source,
  type SourceInput
} from '../../shared/contracts'
import { versions } from '../artifacts/versions'

// 확인함은 사용자가 직접 연 채택 자료뿐이다. 주소만 있는 자료는 열기 전까지 누락으로 남긴다.
export function buildAnalysis(sources: Source[], decisions: Id[]): Analysis {
  const result: Analysis = { verified: [], assumptions: [], missing: [], excluded: [], decisions: [...decisions] }
  for (const s of sources) {
    if (s.status === 'excluded') result.excluded.push({ ...s, kind: 'excluded' })
    else if (s.status === 'failed') result.missing.push({ ...s, kind: 'missing' })
    else if (!s.url.trim()) result.assumptions.push({ ...s, kind: 'assumption' })
    else if (s.checkedAt) result.verified.push({ ...s, kind: 'verified' })
    else result.missing.push({ ...s, kind: 'missing' })
  }
  return result
}
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && !value.includes('\0')
const line = (s: Finding, detail: string) =>
  '- [' + sourceAreas[s.area] + '] ' + (s.url ? s.url + ' · ' : '') + detail + '\n  ' + s.summary

export function analysis(store: Store, spaceId: Id, now: () => Date = () => new Date()) {
  const { db } = store
  const docs = versions(store)
  if (!db.prepare('SELECT 1 FROM spaces WHERE id=?').get(spaceId)) throw new Error('deny')
  function view(): AnalysisView {
    const sources = db
      .prepare('SELECT * FROM sources WHERE spaceId=? ORDER BY rowid')
      .all(spaceId) as unknown as Source[]
    const questions = db
      .prepare('SELECT id,text,decisionId FROM analysis_questions WHERE spaceId=? ORDER BY rowid')
      .all(spaceId) as unknown as AnalysisQuestion[]
    const row = db.prepare('SELECT * FROM analyses WHERE spaceId=?').get(spaceId)
    const docId = row?.docId ? String(row.docId) : null
    return {
      sources,
      questions,
      docId,
      draft: {
        scope: String(row?.scope ?? ''),
        outOfScope: String(row?.outOfScope ?? ''),
        acceptance: String(row?.acceptance ?? '')
      },
      findings: buildAnalysis(sources, docId ? docs.latest(docId).refs : [])
    }
  }
  function saveSource(input: SourceInput, id?: Id) {
    const { area, status, opened } = input
    if (
      !Object.hasOwn(sourceAreas, area) ||
      !Object.hasOwn(sourceStatuses, status) ||
      !text(input.url, 2000) ||
      /[\n\r]/.test(input.url) ||
      !text(input.summary, 4000) ||
      !input.summary.trim() ||
      !text(input.reason, 2000) ||
      (status !== 'failed' && !input.reason.trim()) ||
      typeof opened !== 'boolean' ||
      (opened && (status === 'failed' || !input.url.trim()))
    )
      throw new Error('deny')
    const url = input.url.trim()
    const prior = id
      ? (db.prepare('SELECT url,checkedAt FROM sources WHERE id=? AND spaceId=?').get(id, spaceId) as
          | Pick<Source, 'url' | 'checkedAt'>
          | undefined)
      : undefined
    if (id && !prior) throw new Error('deny')
    const checkedAt = opened ? ((prior?.url === url && prior.checkedAt) || now().toISOString().slice(0, 10)) : null
    const key = id ?? randomUUID()
    db.prepare(
      `INSERT INTO sources VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
 area=excluded.area,url=excluded.url,checkedAt=excluded.checkedAt,summary=excluded.summary,status=excluded.status,reason=excluded.reason`
    ).run(key, spaceId, area, url, checkedAt, input.summary.trim(), status, input.reason.trim())
    return key
  }
  // 앱은 자료를 가져오지 않는다. 사용자의 브라우저로 넘길 수 있는 주소만 돌려준다.
  function link(id: Id) {
    const row = db.prepare('SELECT url FROM sources WHERE id=? AND spaceId=?').get(id, spaceId)
    const url = String(row?.url ?? '')
    if (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('deny')
    return url
  }
  function addQuestion(question: string) {
    if (!text(question, 500) || !question.trim()) throw new Error('deny')
    const id = randomUUID()
    db.prepare('INSERT INTO analysis_questions VALUES(?,?,?,NULL)').run(id, spaceId, question.trim())
    return id
  }
  function answer(id: Id, reply: string) {
    const q = db.prepare('SELECT * FROM analysis_questions WHERE id=? AND spaceId=?').get(id, spaceId)
    if (!q || !text(reply, 12000) || !reply.trim()) throw new Error('deny')
    const body = '질문\n' + String(q.text) + '\n\n답변\n' + reply.trim()
    const decision = q.decisionId
      ? docs.revise(docs.get(String(q.decisionId)).docId, body)
      : docs.latest(
          docs.createDocument(spaceId, body, { title: '결정 · ' + String(q.text).slice(0, 190), kind: 'decision' })
        ).id
    db.prepare('UPDATE analysis_questions SET decisionId=? WHERE id=?').run(decision, id)
    return decision
  }
  function save(draft: AnalysisDraft, decisions: Id[]) {
    const { scope, outOfScope, acceptance } = draft
    const known = docs.list(spaceId)
    if (
      ![scope, outOfScope, acceptance].every((v) => text(v, 20000)) ||
      !Array.isArray(decisions) ||
      new Set(decisions).size !== decisions.length ||
      decisions.some((id) => known.find((v) => v.id === id)?.kind !== 'decision')
    )
      throw new Error('deny')
    const current = view()
    const result = buildAnalysis(current.sources, decisions)
    const open = current.questions.filter((q) => !q.decisionId || !decisions.includes(q.decisionId))
    const list = (items: string[]) => (items.length ? items.join('\n') : '없음')
    const body = [
      '## 범위\n' + (scope.trim() || '미작성'),
      '## 제외 범위\n' + (outOfScope.trim() || '미작성'),
      '## 인수 조건\n' + (acceptance.trim() || '미작성'),
      '## 미결정 질문\n' + list(open.map((q) => '- ' + q.text)),
      '## 반영한 결정\n' +
        list(
          decisions.map((id) => {
            const v = known.find((v) => v.id === id)!
            return '- ' + v.topic + ' / ' + v.title + ' · v' + v.number
          })
        ),
      '## 확인한 자료\n' +
        list(result.verified.map((s) => line(s, '확인일 ' + s.checkedAt + ' · 채택 이유: ' + s.reason))),
      '## 추정 (출처 없음)\n' + list(result.assumptions.map((s) => line(s, '출처 없음 · ' + s.reason))),
      '## 누락 항목\n' +
        list(
          result.missing.map((s) =>
            line(s, (s.status === 'failed' ? '열지 못함' : '직접 확인하지 않음') + (s.reason ? ' · ' + s.reason : ''))
          )
        ),
      '## 제외한 자료\n' + list(result.excluded.map((s) => line(s, '제외 이유: ' + s.reason)))
    ].join('\n\n')
    const input = { title: '요구사항 분석', kind: 'proposal' as const, basis: '', refs: decisions }
    const versionId = current.docId
      ? docs.revise(current.docId, body, input)
      : docs.latest(docs.createDocument(spaceId, body, input)).id
    db.prepare(
      `INSERT INTO analyses VALUES(?,?,?,?,?) ON CONFLICT(spaceId) DO UPDATE SET
 docId=excluded.docId,scope=excluded.scope,outOfScope=excluded.outOfScope,acceptance=excluded.acceptance`
    ).run(spaceId, docs.get(versionId).docId, scope, outOfScope, acceptance)
    return versionId
  }
  return { view, saveSource, link, addQuestion, answer, save }
}
