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
  removedHead: string | null
  connection: 'none' | 'connected' | 'missing' | 'changed'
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
  worktrees: Worktree[]
  pending: SpaceInput[]
}
export interface Inputs {
  archive: { spaceId: Id; archived: boolean }
  detach: { spaceId: Id }
  removeWorktree: { spaceId: Id; worktreeId: Id }
  deleteBranch: { spaceId: Id; branch: string }
  createSpace: { input: SpaceInput }
  attach: { spaceId: Id; path: string }
  workspace: {}
  switchMode: { mode: Mode }
  registerProject: {}
  createGroup: { projectId: Id; name: string; integrationRef?: string }
  select: { projectId: Id; spaceId?: Id }
  addTask: { spaceId: Id; title: string; stage: Stage }
  toggleTask: { id: Id }
}
export const operations = [
  'archive',
  'detach',
  'removeWorktree',
  'deleteBranch',
  'createSpace',
  'attach',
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

export type SpaceInput = { projectId: Id; topic: string; groupId?: Id } & (
  | { mode: 'new'; base: string; branch: string }
  | { mode: 'existing'; branch: string }
  | { mode: 'attach'; path: string }
  | { mode: 'none' }
)
export interface Worktree {
  path: string
  branch: string | null
  missing: boolean
  primary: boolean
  managed: boolean
  id?: Id
}
