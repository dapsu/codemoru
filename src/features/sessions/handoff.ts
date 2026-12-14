import {
  providerNames,
  type SessionEvent,
  type Id,
  type HandoffNotes,
  type Provider,
  type Mode,
  type ConnectionInfo,
  type Route
} from '../../shared/contracts'

export function otherProviders(current: Provider) {
  return (Object.keys(providerNames) as Provider[]).filter((provider) => provider !== current)
}
export function handoffTargets(current: Provider, mode: Mode, connections: Record<Provider, ConnectionInfo>) {
  const targets: { provider: Provider; route: Route }[] = []
  for (const provider of otherProviders(current)) {
    const info = connections[provider]
    if (mode === 'demo') targets.push({ provider, route: 'demo' })
    else {
      if (info.subscriptionConnected) targets.push({ provider, route: 'subscription' })
      if (info.enabled && info.ready) targets.push({ provider, route: 'api' })
    }
  }
  return targets
}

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

// Only message fragments are portable. IDs, permissions and connection state stay local.
export function handoff(events: SessionEvent[], refs: Id[], notes: HandoffNotes) {
  const ids = new Set(refs)
  const selected = events.filter((e) => ids.has(e.eventId) && ['user', 'delta'].includes(e.kind))
  if (selected.length !== refs.length || ids.size !== refs.length) throw new Error('refs')
  const { summary, decision, version } = notes
  const parts = [
    summary.trim() && '요약\n' + summary.trim(),
    decision.trim() && '결정\n' + decision.trim(),
    version.trim() && '버전\n' + version.trim()
  ]
  parts.push(...messages(selected).map((e) => e.payload.text ?? ''))
  return parts.filter(Boolean).join('\n\n')
}
