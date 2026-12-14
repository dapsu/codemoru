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
export interface Group {
  id: Id
  name: string
  integrationRef: string | null
}
export interface Space {
  id: Id
  topic: string
  groupId: Id | null
  branch: string | null
  stage: Stage | null
  worktreeId: Id | null
  archived: number
}
export interface Task {
  id: Id
  title: string
  done: boolean
  stage: Stage
}
export interface Refs {
  local: string[]
  remote: string[]
  prefix: string
}
export interface Workspace {
  mode: Mode
  projects: Project[]
  projectId: Id | null
  groups: Group[]
  spaces: Space[]
  spaceId: Id | null
  tasks: Task[]
  refs: Refs
  offline: boolean
}
export interface Inputs {
  workspace: {}
  switchMode: { mode: Mode }
  registerProject: {}
  createGroup: { projectId: Id; name: string; integrationRef?: string }
  select: { projectId: Id; spaceId?: Id }
  addTask: { spaceId: Id; title: string; stage: Stage }
  toggleTask: { id: Id }
}
export const operations = [
  'workspace',
  'switchMode',
  'registerProject',
  'createGroup',
  'select',
  'addTask',
  'toggleTask'
] as const satisfies readonly (keyof Inputs)[]
export type Command = { [K in keyof Inputs]: { kind: K } & Inputs[K] }[keyof Inputs]
export type Result = { ok: true; data: Workspace } | { ok: false; code: string; recovery: string }
export type Bridge = { [K in keyof Inputs]: (input: Inputs[K]) => Promise<Result> }
