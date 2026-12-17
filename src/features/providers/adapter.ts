import type {
  EventKind,
  EventPayload,
  Id,
  ModelOption,
  Provider,
  Route,
  Session
} from '../../shared/contracts'

export interface Capabilities {
  provider: Provider
  route: Route
  models: ModelOption[]
  skills: string[]
  skillLookup?: 'available' | 'failed' | 'unsupported'
  stream: boolean
  cancel: boolean
  resume: boolean
  approval: boolean
  note: string
}
export interface TurnInput {
  permissions: 'conversation'
  session: Omit<Session, 'events'>
  turnId: Id
  text: string
  model: string
  route: Route
}
export interface Frame {
  kind: EventKind
  payload: EventPayload
}
export type NativeCall = (input: {
  turnId: Id
  name: string
  digest: string
  signal: AbortSignal
  allowDelegation: false
  tools: []
}) => Promise<{
  status: 'completed' | 'rejected'
  invocationId: Id
  turnId: Id
  digest: string
  text: string
}>
export interface ProviderAdapter {
  native?: {
    supports: (name: string, digest: string, model: string) => boolean
    invoke: (turn: TurnInput, request: Parameters<NativeCall>[0]) => ReturnType<NativeCall>
  }
  capabilities(): Promise<Capabilities>
  start(input: TurnInput): AsyncIterable<Frame>
  decide(requestId: Id, allow: boolean): Promise<void>
  cancel(turnId: Id): Promise<void>
  resume(thread: Id): Promise<void>
  close(): void
}
export function frame(kind: EventKind, text: string): Frame {
  return { kind, payload: { text } }
}
