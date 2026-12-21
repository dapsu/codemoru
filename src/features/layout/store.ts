import type { Store } from '../../main/storage/open'
import type { Bounds, Id, Layout } from '../../shared/contracts'
import { defaultLayout, normalize, parseLayout } from './panes'

export function layouts(store: Store) {
  const { db } = store
  function exists(spaceId: Id) {
    if (!db.prepare('SELECT 1 FROM spaces WHERE id=?').get(spaceId)) throw new Error('deny')
  }
  function saveLayout(spaceId: Id, layout: Layout) {
    exists(spaceId)
    const parsed = parseLayout(layout, spaceId)
    if (!parsed) throw new Error('deny')
    db.prepare('INSERT OR REPLACE INTO layouts VALUES(?,?)').run(spaceId, JSON.stringify(parsed))
  }
  // 저장된 배치를 이 스페이스의 세션과 문서에 맞춰 돌려준다. 다른 스페이스의 탭은 남지 않는다.
  function restoreLayout(spaceId: Id, bounds: Bounds): Layout {
    exists(spaceId)
    const row = db.prepare('SELECT layout FROM layouts WHERE spaceId=?').get(spaceId)
    const read = (): Layout | null => {
      try {
        return row ? parseLayout(JSON.parse(String(row.layout)), spaceId) : null
      } catch {
        return null
      }
    }
    const saved = read()
    const ids = (table: 'sessions' | 'documents') =>
      db
        .prepare('SELECT id FROM ' + table + ' WHERE spaceId=?')
        .all(spaceId)
        .map((r) => String(r.id))
    const size =
      Number.isFinite(bounds?.width) && Number.isFinite(bounds?.height) && bounds.width > 0 && bounds.height > 0
        ? { width: bounds.width, height: bounds.height }
        : undefined
    return normalize(saved ?? defaultLayout(spaceId), { sessions: ids('sessions'), docs: ids('documents'), bounds: size })
  }
  return { saveLayout, restoreLayout }
}
