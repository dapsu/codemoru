export type Id = string
export type Provider = 'codex' | 'claude'
export const stages = {
  analysis: '요구사항 분석',
  design: '기능 설계',
  implementation: '구현',
  review: '리뷰'
}
export type Stage = keyof typeof stages
export type Mode = 'demo' | 'live'
export interface Project {
  id: Id
  name: string
  root: string | null
  prTarget: string | null
}
export interface Workspace {
  mode: Mode
  projects: Project[]
}
export interface Inputs {
  workspace: {}
  switchMode: { mode: Mode }
}
export const operations = [
  'workspace',
  'switchMode',
] as const satisfies readonly (keyof Inputs)[]
export type Command = { [K in keyof Inputs]: { kind: K } & Inputs[K] }[keyof Inputs]
export type Result = { ok: true; data: Workspace } | { ok: false; code: string; recovery: string }
export type Bridge = { [K in keyof Inputs]: (input: Inputs[K]) => Promise<Result> }
