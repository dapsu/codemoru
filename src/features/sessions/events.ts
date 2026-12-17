import { randomUUID } from 'node:crypto'
import type { Store } from '../../main/storage/open'
import type {
  Id,
  Provider,
  Session,
  SessionEvent,
  SessionStatus,
  Route,
  Conversation
} from '../../shared/contracts'

export const active = (s: SessionStatus) => s === 'running' || s === 'waitingApproval'
const initialized = new WeakSet<Store>()
export function sessions(store: Store) {
  const { db } = store
  if (!initialized.has(store)) {
    store.transaction(() => {
      db.exec(
        "UPDATE sessions SET status='interrupted' WHERE status IN ('running','waitingApproval'); UPDATE session_turns SET status='interrupted' WHERE status IN ('running','waitingApproval')"
      )
    })
    initialized.add(store)
  }
  function get(id: Id) {
    const row = db.prepare('SELECT * FROM sessions WHERE id=?').get(id)
    if (!row) throw new Error('session')
    return { ...row, draftRefs: JSON.parse(String(row.draftRefs)) } as unknown as Omit<Session, 'events'>
  }
  function select(spaceId: Id, id: Id) {
    if (get(id).spaceId !== spaceId) throw new Error('session')
    db.prepare('INSERT OR REPLACE INTO selected_session VALUES(?,?)').run(spaceId, id)
  }
  function create(
    spaceId: Id,
    provider: Provider,
    title: string,
    role: Session['role'] = 'free',
    parentId: Id | null = null,
    route: Route | null = null
  ) {
    if (
      !['codex', 'claude'].includes(provider) ||
      !title.trim() ||
      title.length > 100 ||
      (parentId && get(parentId).spaceId !== spaceId)
    )
      throw new Error('session')
    if (
      !['lead', 'child', 'free'].includes(role) ||
      (role === 'child' ? !parentId || get(parentId).role !== 'lead' : parentId !== null)
    )
      throw new Error('role')
    const id = randomUUID()
    db.prepare(
      'INSERT INTO sessions(id,spaceId,provider,title,role,parentId,route) VALUES(?,?,?,?,?,?,?)'
    ).run(id, spaceId, provider, title.trim(), role, parentId, route)
    select(spaceId, id)
    return get(id)
  }
  function deleteSession(spaceId: Id, id: Id, turnId: Id | null) {
    store.transaction(() => {
      const session = get(id)
      if (session.spaceId !== spaceId || session.turnId !== turnId || active(session.status))
        throw new Error('stale')
      const selected = db.prepare('DELETE FROM selected_session WHERE spaceId=? AND id=?').run(spaceId, id)
      if (!selected.changes) throw new Error('stale')
      // Keep individual conversations, including drafts and remote thread IDs.
      db.prepare("UPDATE sessions SET parentId=NULL,role='free' WHERE spaceId=? AND parentId=?").run(
        spaceId,
        id
      )
      db.prepare('DELETE FROM session_events WHERE sessionId=?').run(id)
      db.prepare('DELETE FROM session_turns WHERE sessionId=?').run(id)
      db.prepare('DELETE FROM sessions WHERE id=?').run(id)
      db.prepare(
        'INSERT INTO selected_session(spaceId,id) SELECT spaceId,id FROM sessions WHERE spaceId=? ORDER BY rowid DESC LIMIT 1'
      ).run(spaceId)
    })
  }
  function restore(spaceId: Id): Session[] {
    const rows = db.prepare('SELECT * FROM sessions WHERE spaceId=? ORDER BY rowid').all(spaceId)
    return rows.map((row) => {
      const events = db
        .prepare(
          `SELECT e.* FROM session_events e JOIN session_turns t ON t.id=e.turnId
      WHERE e.sessionId=? ORDER BY t.rowid,e.seq`
        )
        .all(row.id)
        .map((e) => ({ ...e, payload: JSON.parse(String(e.payload)) }))
      return { ...row, events, draftRefs: JSON.parse(String(row.draftRefs)) } as unknown as Session
    })
  }
  function waiting(): Record<Id, number> {
    return Object.fromEntries(
      db
        .prepare(
          `SELECT spaceId,COUNT(*) AS count FROM sessions
    WHERE status='waitingApproval' OR (status='waitingInput' AND turnId IS NOT NULL)
    GROUP BY spaceId`
        )
        .all()
        .map((r) => [r.spaceId, r.count])
    )
  }
  function snapshot(spaceId: Id): Conversation {
    const selected = db.prepare('SELECT id FROM selected_session WHERE spaceId=?').get(spaceId)
    return { sessions: restore(spaceId), selected: selected ? String(selected.id) : null, waiting: waiting() }
  }
  function draft(id: Id, text: string, model: string, refs: Id[] = []) {
    if (
      typeof text !== 'string' ||
      typeof model !== 'string' ||
      text.length > 64000 ||
      !/^[a-zA-Z0-9_.:-]{0,120}$/.test(model)
    )
      throw new Error('input')
    db.prepare('UPDATE sessions SET draft=?,model=?,draftRefs=? WHERE id=?').run(
      text,
      model,
      JSON.stringify(refs),
      id
    )
  }
  function begin(id: Id, text: string, route: Route, model = '', preserveDraft = false) {
    const turnId = randomUUID()
    store.transaction(() => {
      const session = get(id)
      if (
        active(session.status) ||
        session.status === 'interrupted' ||
        !text.trim() ||
        text.length > 64000 ||
        (session.route && session.route !== route)
      )
        throw new Error('session')
      if (!preserveDraft || !session.draft) draft(id, '', model)
      db.prepare(
        "INSERT INTO session_turns(id,sessionId,model,route,status,started) VALUES(?,?,?,?,'running',?)"
      ).run(turnId, id, model, route, Date.now())
      db.prepare("UPDATE sessions SET status='running',turnId=?,route=? WHERE id=?").run(turnId, route, id)
      db.prepare("INSERT INTO session_events VALUES(?,?,?,0,'user',?)").run(
        id,
        turnId,
        randomUUID(),
        JSON.stringify({ text })
      )
    })
    return turnId
  }
  function record(e: SessionEvent) {
    return store.transaction(() => {
      const row = get(e.sessionId)
      if (row.turnId !== e.turnId || !active(row.status)) return false
      const { sessionId, turnId, eventId, seq, kind, payload } = e
      const updated = db
        .prepare('INSERT OR IGNORE INTO session_events VALUES(?,?,?,?,?,?)')
        .run(sessionId, turnId, eventId, seq, kind, JSON.stringify(payload))
      if (!updated.changes) return false
      if (kind === 'remote') {
        if (payload.thread)
          db.prepare('UPDATE sessions SET thread=? WHERE id=?').run(payload.thread, sessionId)
        if (payload.remoteTurn)
          db.prepare('UPDATE session_turns SET remoteTurn=? WHERE id=?').run(payload.remoteTurn, turnId)
      }
      const status: SessionStatus =
        kind === 'approval'
          ? 'waitingApproval'
          : kind === 'decision'
            ? 'running'
            : kind === 'input'
              ? 'waitingInput'
              : kind === 'completed' || kind === 'failed' || kind === 'cancelled'
                ? kind
                : row.status
      if (status !== row.status) {
        db.prepare('UPDATE sessions SET status=? WHERE id=?').run(status, sessionId)
        db.prepare('UPDATE session_turns SET status=? WHERE id=?').run(status, turnId)
      }
      return true
    })
  }
  function reconnect(id: Id) {
    db.prepare(
      "UPDATE sessions SET status='waitingInput',turnId=NULL WHERE id=? AND status='interrupted'"
    ).run(id)
  }
  return { create, select, deleteSession, get, restore, snapshot, waiting, begin, record, draft, reconnect }
}
