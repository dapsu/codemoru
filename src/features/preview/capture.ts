import { randomUUID } from 'node:crypto'
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { Store } from '../../main/storage/open'
import type {
  CaptureInput,
  Frame,
  FrameComparison,
  Id,
  PreviewFeedback,
  PreviewView
} from '../../shared/contracts'
import { versions } from '../artifacts/versions'
import { sessions } from '../sessions/events'

const keys = ['viewport', 'browser', 'data', 'login'] as const
// 시안이 끼면 실제 검증이 아니다. 실제 캡처끼리도 조건이 하나라도 다르거나 비어 있으면 같다고 보지 않는다.
export function compareFrames(left?: Frame, right?: Frame): FrameComparison['verdict'] {
  if (!left || !right) return 'unverified'
  if (left.kind === 'mock' || right.kind === 'mock') return 'draft'
  if (!left.captured || !right.captured) return 'unverified'
  return keys.every((k) => left[k].trim() && left[k].trim() === right[k].trim()) ? 'comparable' : 'unverified'
}
// 같은 크기의 RGBA 픽셀 둘을 칸 단위로 견준다.
export function diffRegions(a: Uint8Array, b: Uint8Array, width: number, height: number, cell = 16) {
  if (a.length !== width * height * 4 || b.length !== a.length) throw new Error('size')
  const cells: FrameComparison['cells'] = []
  let total = 0
  for (let y = 0; y < height; y += cell)
    for (let x = 0; x < width; x += cell) {
      total++
      const w = Math.min(cell, width - x),
        h = Math.min(cell, height - y)
      let changed = false
      for (let row = y; row < y + h && !changed; row++) {
        const start = (row * width + x) * 4
        for (let i = start; i < start + w * 4; i++)
          if (a[i] !== b[i]) {
            changed = true
            break
          }
      }
      if (changed) cells.push({ x, y, width: w, height: h })
    }
  return { ratio: total ? cells.length / total : 0, cells }
}
const types: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
}
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && !/[\0\r\n]/.test(value)
type Row = Omit<Frame, 'captured'> & { file: string | null }

export function previews(
  store: Store,
  spaceId: Id,
  deps: { measure?: (path: string) => { width: number; height: number }; now?: () => Date } = {}
) {
  const { db } = store
  const docs = versions(store)
  const directory = join(store.directory, 'previews')
  const now = () => (deps.now?.() ?? new Date()).toISOString()
  if (!db.prepare('SELECT 1 FROM spaces WHERE id=?').get(spaceId)) throw new Error('deny')
  function row(id: Id) {
    const found = db.prepare('SELECT * FROM frames WHERE id=? AND spaceId=?').get(id, spaceId)
    if (!found) throw new Error('deny')
    return found as unknown as Row
  }
  const frame = ({ file, ...rest }: Row): Frame => ({ ...rest, captured: !!file })
  function view(): PreviewView {
    return {
      frames: (
        db.prepare('SELECT * FROM frames WHERE spaceId=? ORDER BY rowid').all(spaceId) as unknown as Row[]
      ).map(frame),
      feedback: db
        .prepare(
          `SELECT f.* FROM preview_feedback f JOIN frames r ON r.id=f.frameId WHERE r.spaceId=? ORDER BY f.rowid`
        )
        .all(spaceId) as unknown as PreviewFeedback[]
    }
  }
  function insert(id: Id, kind: Frame['kind'], input: CaptureInput, versionId: Id | null, file: string | null) {
    const size = file ? deps.measure?.(join(directory, file)) : undefined
    db.prepare('INSERT INTO frames VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id,
      spaceId,
      kind,
      input.label.trim(),
      versionId,
      file,
      input.viewport.trim(),
      input.browser.trim(),
      input.data.trim(),
      input.login.trim(),
      size?.width ?? null,
      size?.height ?? null,
      now()
    )
    return id
  }
  // 시안은 이 스페이스에 저장된 문서 버전의 본문이다. 버전은 바뀌지 않으므로 피드백이 가리키는 대상도 고정된다.
  function addMock(versionId: Id, label: string) {
    const version = docs.list(spaceId).find((v) => v.id === versionId)
    if (!version || version.spaceId !== spaceId || !text(label, 200) || !label.trim()) throw new Error('deny')
    return insert(randomUUID(), 'mock', { label, viewport: '', browser: '', data: '', login: '' }, versionId, null)
  }
  function mock(id: Id) {
    const found = row(id)
    if (found.kind !== 'mock' || !found.versionId) throw new Error('deny')
    return docs.get(found.versionId).body
  }
  // 실제 화면은 사용자가 고른 캡처 파일을 앱 저장소로 복사해 둔다. 찍은 조건을 모두 적어야 한다.
  function addCapture(source: string, input: CaptureInput) {
    const extension = extname(source).toLowerCase()
    const stat = lstatSync(source)
    if (
      !Object.hasOwn(types, extension) ||
      !stat.isFile() ||
      stat.size > 10000000 ||
      ![input.label, ...keys.map((k) => input[k])].every((v) => text(v, 200) && v.trim())
    )
      throw new Error('deny')
    const id = randomUUID()
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    copyFileSync(source, join(directory, id + extension), constants.COPYFILE_EXCL)
    return insert(id, 'actual', input, null, id + extension)
  }
  function capture(id: Id) {
    const found = row(id)
    if (found.kind !== 'actual' || !found.file) throw new Error('deny')
    return { body: readFileSync(join(directory, found.file)), type: types[extname(found.file)], path: join(directory, found.file) }
  }
  function verdict(left: Id, right: Id) {
    return compareFrames(frame(row(left)), frame(row(right)))
  }
  // 피드백은 시안에만 남긴다. 세션을 고르면 그 세션의 입력 초안 끝에 더할 뿐 전송하지 않는다.
  function addFeedback(frameId: Id, feedback: string, sessionId?: Id) {
    const found = row(frameId)
    if (found.kind !== 'mock' || !found.versionId || !text(feedback.replace(/[\r\n]/g, ' '), 4000) || !feedback.trim())
      throw new Error('deny')
    const repo = sessions(store)
    const session = sessionId ? repo.get(sessionId) : undefined
    if (session && session.spaceId !== spaceId) throw new Error('deny')
    const version = docs.get(found.versionId)
    store.transaction(() => {
      db.prepare('INSERT INTO preview_feedback VALUES(?,?,?,?,?,?)').run(
        randomUUID(),
        frameId,
        version.id,
        session?.id ?? null,
        feedback.trim(),
        now()
      )
    })
    if (session) {
      const note =
        '[시안 피드백 · ' + found.label + ' · ' + version.title + ' v' + version.number + ']\n' + feedback.trim()
      repo.draft(session.id, [session.draft, note].filter(Boolean).join('\n\n'), session.model, session.draftRefs)
    }
  }
  return { view, addMock, mock, addCapture, capture, verdict, addFeedback }
}
// 미리 보기 주소로 들어온 요청은 스페이스를 모른다. 프레임이 속한 스페이스를 찾아 그 범위로만 내준다.
export function owner(store: Store, frameId: Id) {
  const found = store.db.prepare('SELECT spaceId FROM frames WHERE id=?').get(frameId)
  if (!found) throw new Error('deny')
  return String(found.spaceId)
}
