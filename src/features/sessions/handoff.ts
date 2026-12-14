import type { SessionEvent, Id } from '../../shared/contracts'

export function messages(events: SessionEvent[]) {
  const rows: (SessionEvent & { refs: Id[] })[] = []
  for (const event of events) {
    if (event.kind === 'remote' || event.kind === 'completed') continue
    const prev = rows.at(-1)
    if (prev?.kind === 'delta' && event.kind === 'delta' && prev.turnId === event.turnId) {
      prev.payload.text = (prev.payload.text ?? '') + (event.payload.text ?? '')
      prev.refs.push(event.eventId)
    } else rows.push({ ...event, payload: { ...event.payload }, refs: [event.eventId] })
  }
  return rows
}
