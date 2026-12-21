import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { Store } from '../../main/storage/open'
import {
  findingCategories,
  findingStatuses,
  severities,
  type FindingInput,
  type Id,
  type Review,
  type ReviewFinding,
  type ReviewView
} from '../../shared/contracts'
import { versions } from '../artifacts/versions'
import { sensitive, snapshot } from './snapshot'

// 요구사항과 품질 검토는 항상 하고, 나머지는 변경 파일이나 사용자의 선택이 있을 때만 더한다.
export function reviewRoles(files: string[], flags: { performance?: boolean; security?: boolean } = {}) {
  const roles = [
    { role: 'spec-review', reason: '요구사항 대조' },
    { role: 'quality-review', reason: '품질과 회귀' }
  ]
  if (files.some((f) => /\.(vue|[jt]sx|s?css|html)$/i.test(f)))
    roles.push({ role: 'ui-review', reason: '화면 파일 변경' })
  if (files.some((f) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[^/]+$/i.test(f)))
    roles.push({ role: 'tester', reason: '테스트 파일 변경' })
  if (flags.performance) roles.push({ role: 'performance-review', reason: '사용자 선택' })
  if (flags.security) roles.push({ role: 'security-review', reason: '사용자 선택' })
  return roles
}
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && !value.includes('\0')
function relative(location: string) {
  const path = location.replace(/:\d+$/, '')
  return (
    !!path &&
    !/[\r\n\\]/.test(path) &&
    !isAbsolute(path) &&
    !sensitive(path) &&
    path.split('/').every((p) => p && p !== '.' && p !== '..' && p !== '.git')
  )
}

export function reviews(store: Store, spaceId: Id, now: () => Date = () => new Date()) {
  const { db } = store
  const shots = snapshot(store)
  const linked = !!shots.root(spaceId)
  function list(): Review[] {
    return db
      .prepare('SELECT * FROM reviews WHERE spaceId=? ORDER BY rowid DESC')
      .all(spaceId)
      .map((row): Review => {
        const r = row as unknown as Omit<Review, 'files' | 'untracked' | 'skipped' | 'findings'> &
          Record<'files' | 'untracked' | 'skipped', string>
        return {
          ...r,
          files: JSON.parse(r.files) as string[],
          untracked: JSON.parse(r.untracked) as string[],
          skipped: JSON.parse(r.skipped) as Review['skipped'],
          findings: db
            .prepare('SELECT * FROM findings WHERE reviewId=? ORDER BY rowid')
            .all(r.id) as unknown as ReviewFinding[]
        }
      })
  }
  async function view(flags: Parameters<typeof reviewRoles>[1] = {}): Promise<ReviewView> {
    const items = list()
    const latest = items[0]
    // 같은 기준과 같은 미추적 선택으로 다시 읽어 지문을 견준다. 읽지 못하면 현재 기준이라 하지 않는다
    const current = latest
      ? await shots.captureScope(spaceId, latest.baseRef, latest.untracked).catch(() => null)
      : null
    const state: ReviewView['state'] = !latest
      ? 'none'
      : !current
        ? linked
          ? 'changed'
          : 'unreadable'
        : current.digest === latest.digest
          ? 'current'
          : 'changed'
    const baseRefs = await shots.refs(spaceId).catch((): string[] => [])
    const place = db
      .prepare(
        `SELECT g.integrationRef,p.prTarget FROM spaces s JOIN projects p ON p.id=s.projectId
 LEFT JOIN groups g ON g.id=s.groupId AND g.projectId=s.projectId WHERE s.id=?`
      )
      .get(spaceId)
    const wanted = [place?.integrationRef, place?.prTarget].filter((v): v is string => typeof v === 'string' && !!v)
    const suggestedBase =
      wanted.flatMap((name) => [name, 'origin/' + name]).find((name) => baseRefs.includes(name)) ?? ''
    return {
      linked,
      baseRefs,
      suggestedBase,
      candidates: await shots.candidates(spaceId).catch((): string[] => []),
      reviews: items,
      state,
      stale: state === 'changed' || state === 'unreadable',
      roles: reviewRoles(current?.files ?? latest?.files ?? [], flags)
    }
  }
  async function start(baseRef: string, untracked: string[]) {
    const scope = await shots.captureScope(spaceId, baseRef, untracked)
    const id = randomUUID()
    db.prepare('INSERT INTO reviews VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
      id,
      spaceId,
      scope.baseRef,
      scope.base,
      scope.head,
      scope.digest,
      JSON.stringify(scope.files),
      JSON.stringify(scope.untracked),
      JSON.stringify(scope.skipped),
      list()[0]?.id ?? null,
      now().toISOString()
    )
    return id
  }
  function find(id: Id) {
    const all = list()
    for (const review of all) {
      const finding = review.findings.find((f) => f.id === id)
      if (finding) return { finding, review, latest: all[0] }
    }
    throw new Error('deny')
  }
  // 지적은 진행 중인 최신 리뷰에만 남긴다. 지난 리뷰의 대상은 이미 달라졌을 수 있다.
  function saveFinding(reviewId: Id, input: FindingInput, id?: Id) {
    const { category, severity } = input
    if (
      list()[0]?.id !== reviewId ||
      !Object.hasOwn(findingCategories, category) ||
      !Object.hasOwn(severities, severity) ||
      !text(input.location, 1000) ||
      !relative(input.location.trim()) ||
      !text(input.evidence, 4000) ||
      !input.evidence.trim()
    )
      throw new Error('deny')
    if (id) {
      const { finding } = find(id)
      if (finding.reviewId !== reviewId || finding.status !== 'open') throw new Error('deny')
    }
    const key = id ?? randomUUID()
    db.prepare(
      `INSERT INTO findings VALUES(?,?,?,?,?,?,'open','',NULL,NULL) ON CONFLICT(id) DO UPDATE SET
 category=excluded.category,severity=excluded.severity,location=excluded.location,evidence=excluded.evidence`
    ).run(key, reviewId, category, severity, input.location.trim(), input.evidence.trim())
    return key
  }
  function exclude(id: Id, reason: string) {
    if (find(id).finding.status !== 'open' || !text(reason, 2000) || !reason.trim()) throw new Error('deny')
    db.prepare("UPDATE findings SET status='excluded',reason=? WHERE id=?").run(reason.trim(), id)
  }
  // 수정 요청은 구현 작업 하나를 만들 뿐이다. 실행과 실행 방식은 사용자가 그 작업에서 따로 정한다.
  function requestFix(findingId: Id): Id {
    const { finding } = find(findingId)
    if (finding.status !== 'open') throw new Error('deny')
    const taskId = randomUUID()
    store.transaction(() => {
      db.prepare("INSERT INTO tasks(id,spaceId,title,stage) VALUES (?,?,?,'implementation')").run(
        taskId,
        spaceId,
        ('수정 · ' + finding.location + ' · ' + finding.evidence.replace(/\s+/g, ' ')).slice(0, 200)
      )
      db.prepare("UPDATE findings SET status='fixRequested',taskId=? WHERE id=?").run(taskId, findingId)
    })
    return taskId
  }
  // 해결은 그 지적 뒤에 시작한 재검토에서만 기록한다.
  function resolve(id: Id) {
    const { finding, review, latest } = find(id)
    if (!['open', 'fixRequested'].includes(finding.status) || latest.id === review.id) throw new Error('deny')
    db.prepare("UPDATE findings SET status='resolved',resolvedIn=? WHERE id=?").run(latest.id, id)
  }
  function saveReport(reviewId: Id) {
    const review = list().find((r) => r.id === reviewId)
    if (!review) throw new Error('deny')
    const lines = (items: string[]) => (items.length ? items.join('\n') : '없음')
    const section = (category: FindingInput['category']) =>
      lines(
        review.findings
          .filter((f) => f.category === category)
          .map(
            (f) =>
              '- [' +
              severities[f.severity] +
              '] ' +
              f.location +
              ' · ' +
              findingStatuses[f.status] +
              (f.reason ? ' · ' + f.reason : '') +
              '\n  ' +
              f.evidence
          )
      )
    const body = [
      '## 리뷰 대상\n기준 ' + review.baseRef + ' ' + review.base.slice(0, 7) + ' → HEAD ' + review.head.slice(0, 7),
      '## 변경 파일\n' + lines([...review.files, ...review.untracked.map((f) => f + ' (미추적)')].map((f) => '- ' + f)),
      '## 확인하지 않은 범위\n' + lines(review.skipped.map((s) => '- ' + s.path + ' · ' + s.reason)),
      '## 요구사항 검토\n' + section('spec'),
      '## 품질·회귀 검토\n' + section('quality')
    ].join('\n\n')
    const docs = versions(store)
    return docs.latest(
      docs.createDocument(spaceId, body, {
        title: '리뷰 보고서',
        kind: 'check',
        basis: review.baseRef + '@' + review.base.slice(0, 7) + '..' + review.head.slice(0, 7) + ' · 지문 ' + review.digest.slice(0, 12)
      })
    ).id
  }
  return { view, start, saveFinding, exclude, requestFix, resolve, saveReport }
}
