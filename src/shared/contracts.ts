export type Id = string
export const providerNames = { codex: 'Codex', claude: 'Claude' } as const
export type Provider = keyof typeof providerNames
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

export type Route = 'subscription' | 'api' | 'demo'
export type SessionStatus =
  | 'running'
  | 'waitingInput'
  | 'waitingApproval'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'interrupted'
export type EventKind =
  | 'user'
  | 'delta'
  | 'tool'
  | 'approval'
  | 'decision'
  | 'link'
  | 'input'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'remote'
export interface EventPayload {
  text?: string
  requestId?: Id
  thread?: Id
  remoteTurn?: Id
  permitted?: boolean
}
export interface SessionEvent {
  sessionId: Id
  turnId: Id
  eventId: Id
  seq: number
  kind: EventKind
  payload: EventPayload
}
export interface Session {
  id: Id
  spaceId: Id
  provider: Provider
  title: string
  role: 'lead' | 'child' | 'free'
  parentId: Id | null
  model: string
  draft: string
  draftRefs?: Id[]
  status: SessionStatus
  turnId: Id | null
  thread: Id | null
  route: Route | null
  events: SessionEvent[]
}
export interface Conversation {
  activeSpaces?: Id[]
  runRevision?: number
  connections?: Record<Provider, ConnectionInfo>
  sessions: Session[]
  waiting: Record<Id, number>
  selected: Id | null
}
export interface HandoffNotes {
  summary: string
  decision: string
  version: string
}
export type ChatAction =
  | { kind: 'loginCodex' }
  | { kind: 'billing'; provider: Provider; change: BillingAction }
  | { kind: 'probe'; provider: Provider; route: Route }
  | { kind: 'list' }
  | { kind: 'create'; provider: Provider; title: string; role?: Session['role']; parentId?: Id | null }
  | { kind: 'handoff'; id: Id; provider: Provider; route: Route; refs: Id[]; notes: HandoffNotes }
  | { kind: 'select'; id: Id }
  | { kind: 'deleteSession'; id: Id; turnId: Id | null }
  | { kind: 'draft'; id: Id; refs?: Id[]; text: string; model: string }
  | { kind: 'send'; id: Id; refs?: Id[]; text: string; model: string; route: Route }
  | { kind: 'cancel'; id: Id; turnId: Id }
  | { kind: 'decide'; id: Id; turnId: Id; requestId: Id; allow: boolean }
  | { kind: 'resume'; id: Id }
export type ChatRequest = { mode: Mode; spaceId: Id } & ChatAction
export type ChatResult = { ok: true; data: Conversation } | { ok: false; recovery: string }
export interface ChatBridge {
  request(input: ChatRequest): Promise<ChatResult>
  subscribe(listener: () => void): () => void
}

export type BillingAction =
  | { kind: 'enable'; acknowledged: boolean; key: string; save: boolean }
  | { kind: 'unlock'; acknowledged: boolean }
  | { kind: 'disable' }
  | { kind: 'forget' }
export interface ModelOption {
  value: string
  displayName: string
}
export interface ConnectionInfo {
  skillLookup?: 'available' | 'failed' | 'unsupported'
  checked: boolean
  subscriptionConnected: boolean
  enabled: boolean
  saved: boolean
  ready: boolean
  models: ModelOption[]
  skills: string[]
  note: string
}
export const artifactKinds = { decision: '사용자 결정', proposal: 'AI 제안', check: '검사 결과' }
export interface ArtifactInput {
  title: string
  kind: keyof typeof artifactKinds
  basis: string
  refs: Id[]
  body: string
}
export interface Version extends ArtifactInput {
  id: Id
  docId: Id
  spaceId: Id
  topic: string
  number: number
  approved: boolean
  stale: boolean
  files: { id: Id; name: string }[]
}
export type StudioAction =
  | { kind: 'propose'; input: ProposalInput }
  | { kind: 'reviseProposal'; id: Id; revision: number; plan: RunPlan }
  | { kind: 'cancelProposal'; id: Id; revision: number }
  | { kind: 'roleDefault'; settings: RoleDefault }
  | { kind: 'connectSkills' }
  | { kind: 'listSkills'; provider: Provider; model: string; route: Route }
  | { kind: 'saveGuidance'; guidance: Guidance[] }
  | { kind: 'planProposal'; plan: RunPlan; text: string }
  | { kind: 'confirmRun'; id: Id; revision: number; consent: Omit<RunConsent, 'spaceId'> }
  | { kind: 'redirect'; id: Id; text: string }
  | { kind: 'cancelRun'; id: Id }
  | { kind: 'createRole'; name: string; instructions: string; tools: Permission[] }
  | { kind: 'savePreset'; name: string; choices: AgentChoice[] }
  | { kind: 'markdown'; folder?: string; name?: string; docId?: Id }
  | { kind: 'sync'; preview: SyncPreview; action: SyncAction; merged?: string }
  | { kind: 'importFile' }
  | { kind: 'list' }
  | { kind: 'save'; input: ArtifactInput; previous?: Id }
  | { kind: 'approve' | 'restore' | 'attach'; id: Id }
  | { kind: 'openAttachment'; id: Id }
  | { kind: 'saveSource'; input: SourceInput; id?: Id }
  | { kind: 'openSource'; id: Id }
  | { kind: 'addQuestion'; text: string }
  | { kind: 'answerQuestion'; id: Id; text: string }
  | { kind: 'saveAnalysis'; draft: AnalysisDraft; decisions: Id[] }
  | { kind: 'saveEvidence'; input: EvidenceInput; id?: Id }
  | { kind: 'saveChange'; input: ChangeInput; id?: Id }
  | { kind: 'saveDesign'; draft: DesignDraft; refs: Id[] }
  | { kind: 'implementation' }
  | { kind: 'linkTask'; id: Id; depends: Id[] }
  // 요청 봉투의 mode(데모·실사용)와 겹치지 않게 실행 방식은 method로 보낸다
  | { kind: 'executeTask'; id: Id; inputVersion: Id; method: RunStep['mode']; assistant?: Assistant }
  | { kind: 'recordCheck'; executionId: Id; input: CheckInput }
  | { kind: 'review'; performance?: boolean; security?: boolean }
  | { kind: 'startReview'; baseRef: string; untracked: string[] }
  | { kind: 'saveFinding'; reviewId: Id; input: FindingInput; id?: Id }
  | { kind: 'excludeFinding'; id: Id; reason: string }
  | { kind: 'requestFix' | 'resolveFinding'; id: Id }
  | { kind: 'saveReviewReport'; reviewId: Id }
  | { kind: 'diff'; baseRef: string; file?: string }
  | { kind: 'preview' }
  | { kind: 'addMock'; versionId: Id; label: string }
  | { kind: 'addCapture'; input: CaptureInput }
  | { kind: 'compareFrames'; left: Id; right: Id }
  | { kind: 'addFeedback'; frameId: Id; text: string; sessionId?: Id }
export interface Studio {
  proposal?: RunProposal
  skills?: SkillOption[]
  runs: RunRecord[]
  analysis: AnalysisView
  design: DesignView
  implementation?: ImplementationView
  review?: ReviewView
  preview?: PreviewView
  diff?: DiffView
  comparison?: FrameComparison
  taskResult?: TaskResult
  guidance: Guidance[]
  library: AgentLibrary
  markdown?: MarkdownInfo
  versions: Version[]
  saved?: Id
}
export interface StudioBridge {
  request(
    input: StudioAction & { mode: Mode; spaceId: Id }
  ): Promise<{ ok: true; data: Studio } | { ok: false; recovery: string }>
}
export type SyncState = 'same' | 'import' | 'export' | 'conflict' | 'missing'
export interface SyncPreview {
  docId?: Id
  name: string
  folder: string
  app: string
  disk: string | null
  stamp: string
  state: SyncState
  linked: boolean
  copyName: string
}
export type SyncAction = 'import' | 'export' | 'copy' | 'merge' | 'link'
export interface MarkdownInfo {
  folder: string
  names: string[]
  links: Record<Id, string>
  preview?: SyncPreview
}
export const permissions = { conversation: '대화만', references: '선택 자료 읽기', write: '워크트리 쓰기' }
export type Permission = keyof typeof permissions
export interface AgentRole {
  id: Id
  name: string
  instructions: string
  tools: Permission[]
}
export interface AgentChoice {
  role: Id
  provider: Provider
  model: string
  skill: string
  permission: Permission
}
export interface AgentLibrary {
  defaults: Record<Id, RoleDefault>
  roles: AgentRole[]
  presets: { name: string; choices: AgentChoice[] }[]
}
export const guidanceScopes = { personal: '개인', project: '프로젝트', group: '그룹', space: '스페이스' }
export interface Guidance {
  scope: keyof typeof guidanceScopes
  text: string
}
export interface RunConsent {
  spaceId: Id
  sourceId?: Id
  delegated?: Id[]
  paid?: boolean
  external?: boolean
}
export interface RunStep extends AgentChoice {
  application?: SkillOption
  stage?: Stage
  id: Id
  mode: 'single' | 'delegated'
  depends: Id[]
  text: string
  route: Route
}
export interface RunPlan {
  requestId?: Id
  sourceText?: string
  sourceTurnId?: Id | null
  sourceId?: Id
  spaceId: Id
  stage: Stage
  refs: Id[]
  decisions: Id[]
  steps: RunStep[]
  guidance: Guidance[]
}
export interface RunRevision {
  evidence?: string
  revision: number
  text: string
  result: string
  status: SessionStatus | 'queued'
}
export interface RunTask extends RunRevision {
  id: Id
  step: RunStep
  role: AgentRole
  procedure: string
  sessionId: Id
  history: RunRevision[]
}
export interface RunRecord {
  id: Id
  plan: RunPlan
  leadId: Id
  treeId: Id | null
  summary: string
  tasks: RunTask[]
}
export interface RequestIntent {
  kind: 'chat' | 'clarify' | 'work'
  stages: Stage[]
  ui: boolean
  debug: boolean
  reason: string
}
export interface SkillOption {
  key: string
  name: string
  source: string
  version: string
  digest: string
  requires: string[]
  method: 'builtin' | 'instructions' | 'native' | 'blocked'
  reason: string
}
export type RoleDefault = Pick<AgentChoice, 'role' | 'provider' | 'model' | 'skill'> &
  Pick<AgentRole, 'tools' | 'instructions'>
export interface SkillPicks {
  request?: string
  preset?: string
  user?: string
}
export interface SkillSelection {
  key: string
  available: boolean
  reason: string
}
export interface ProposalInput {
  spaceId: Id
  sourceId?: Id
  text: string
  choice: 'auto' | Stage
  ui?: boolean
  provider: Provider
  model: string
  route: Route
  refs: Id[]
}
export interface RunProposal {
  id: Id
  revision: number
  intent: RequestIntent
  plan: RunPlan
  text: string
  eligible: Id[]
  calls: number
  skills: (SkillOption | null)[]
  roles: AgentRole[]
  issues: string[]
}
export const sourceAreas = { service: '서비스 사례', technical: '기술 근거', code: '코드' }
export const sourceStatuses = { adopted: '채택', excluded: '제외', failed: '열지 못함' }
export interface SourceInput {
  area: keyof typeof sourceAreas
  /** URL 또는 파일 위치. 비어 있으면 출처 없는 추정이다. */
  url: string
  summary: string
  status: keyof typeof sourceStatuses
  reason: string
  /** 사용자가 이 자료를 직접 열어 확인했다는 표시. 앱은 자료를 대신 열지 않는다. */
  opened: boolean
}
export interface Source extends Omit<SourceInput, 'opened'> {
  id: Id
  spaceId: Id
  checkedAt: string | null
}
export const findingKinds = { verified: '확인함', assumption: '추정', missing: '누락', excluded: '제외' }
export type Finding = Source & { kind: keyof typeof findingKinds }
export interface Analysis {
  verified: Finding[]
  assumptions: Finding[]
  missing: Finding[]
  excluded: Finding[]
  decisions: Id[]
}
export interface AnalysisDraft {
  scope: string
  outOfScope: string
  acceptance: string
}
export interface AnalysisQuestion {
  id: Id
  text: string
  decisionId: Id | null
}
export interface AnalysisView {
  sources: Source[]
  questions: AnalysisQuestion[]
  draft: AnalysisDraft
  docId: Id | null
  findings: Analysis
}
export const evidenceKinds = {
  guidance: '지침',
  similar: '유사 구현',
  utility: '공용 유틸·호출부',
  history: '관련 이력'
}
export const evidenceStates = {
  verified: '확인함',
  missing: '위치 없음',
  unlinked: '워크트리 미연결',
  unchecked: '앱이 확인하지 않음'
}
export interface EvidenceInput {
  kind: keyof typeof evidenceKinds
  /** 워크트리 기준 상대 경로(선택적으로 `:줄`). 관련 이력은 커밋이나 이슈 표기다. */
  location: string
  note: string
}
export interface Evidence extends EvidenceInput {
  id: Id
  spaceId: Id
  /** 조회 시점에 앱이 연결된 워크트리에서 다시 확인한 결과다. */
  state: keyof typeof evidenceStates
}
export interface ChangeInput {
  path: string
  summary: string
  reuse: Id[]
  alternative: string
  cost: string
}
export interface DesignChange extends ChangeInput {
  id: Id
  spaceId: Id
}
export interface DesignOption {
  title: string
  cost: string
  /** 대안이 걸린 변경 파일. 전체에 해당하면 빈 문자열이다. */
  path: string
}
export interface Design {
  inputs: Id[]
  verified: Evidence[]
  unverified: Evidence[]
  changes: DesignChange[]
  alternatives: DesignOption[]
}
export interface DesignDraft {
  summary: string
  ui: boolean
}
export interface DesignView {
  evidence: Evidence[]
  changes: DesignChange[]
  draft: DesignDraft
  docId: Id | null
  previewTaskId: Id | null
  result: Design
}
export const checkPhases = { reproduce: '실패 재현', recheck: '재검사', review: '요구사항·품질 검토' }
export const checkStatuses = { notRun: '미실행', passed: '통과', failed: '실패' }
/** 앱이 읽기 전용 Git으로 읽은 워크트리 상태. digest는 변경 내용까지 반영한 지문이다. */
export interface CodeState {
  head: string
  files: string[]
  digest: string
}
export interface CheckInput {
  phase: keyof typeof checkPhases
  /** 사용자가 직접 실행한 검사 명령이나 검토 대상. 앱은 명령을 실행하지 않는다. */
  command: string
  /** 실행하지 않았으면 null이고 reason에 이유를 적는다. */
  exitCode: number | null
  reason: string
}
export interface CheckRecord extends CheckInput {
  id: Id
  status: keyof typeof checkStatuses
  head: string | null
  files: string[]
  /** 기록할 때의 코드 상태가 지금과 같은지. 다르면 지난 기록이다. */
  current: boolean
  createdAt: string
}
export interface Execution {
  id: Id
  taskId: Id
  inputVersion: Id
  mode: RunStep['mode']
  /** planned는 워크트리 없이 계획만 저장한 기록이다. */
  status: 'planned' | 'started'
  runId: Id | null
  sessions: number
  head: string | null
  files: string[]
  checks: CheckRecord[]
  createdAt: string
}
export interface WorkItem {
  id: Id
  title: string
  done: boolean
  depends: Id[]
  /** 아직 끝나지 않은 선행 작업 */
  blocked: Id[]
  executions: Execution[]
}
export interface ImplementationView {
  linked: boolean
  code: CodeState | null
  items: WorkItem[]
}
/** AI 제안 실행을 함께 시작할 때의 연결과 위임할 역할 */
export interface Assistant {
  provider: Provider
  model: string
  delegated?: Id[]
}
export interface TaskResult {
  status: 'started' | 'planned' | 'waiting'
  executionId: Id | null
  runId: Id | null
  sessions: number
  writes: number
  blocked: Id[]
}
export const severities = { critical: '치명', major: '중요', minor: '경미' }
export const findingCategories = { spec: '요구사항', quality: '품질·회귀' }
export const findingStatuses = {
  open: '열림',
  excluded: '제외',
  fixRequested: '수정 요청',
  resolved: '재검토에서 해결'
}
/** 리뷰를 시작할 때 읽은 대상. digest는 기준 대비 인덱스·작업 파일과 고른 미추적 파일의 내용 지문이다. */
export interface ReviewScope {
  baseRef: string
  base: string
  head: string
  files: string[]
  untracked: string[]
  /** 내용을 읽지 않아 리뷰가 확인하지 않은 파일과 그 이유 */
  skipped: { path: string; reason: string }[]
  digest: string
}
export interface FindingInput {
  category: keyof typeof findingCategories
  severity: keyof typeof severities
  location: string
  evidence: string
}
export interface ReviewFinding extends FindingInput {
  id: Id
  reviewId: Id
  status: keyof typeof findingStatuses
  /** 제외한 이유 */
  reason: string
  taskId: Id | null
  resolvedIn: Id | null
}
export interface Review extends ReviewScope {
  id: Id
  previousId: Id | null
  createdAt: string
  findings: ReviewFinding[]
}
export const reviewStates = {
  none: '리뷰 없음',
  current: '현재 코드 기준',
  changed: '갱신 필요',
  unreadable: '대상 확인 불가'
}
export interface ReviewView {
  linked: boolean
  baseRefs: string[]
  suggestedBase: string
  /** 지금 내용을 읽을 수 있는 미추적 파일 */
  candidates: string[]
  reviews: Review[]
  state: keyof typeof reviewStates
  stale: boolean
  roles: { role: Id; reason: string }[]
}
export const frameVerdicts = {
  draft: '시안 비교 · 실제 화면 검증 아님',
  comparable: '같은 조건의 실제 화면',
  unverified: '미확인'
}
/** 실제 화면을 찍은 조건. 네 값이 모두 같아야 두 캡처를 비교할 수 있다. */
export interface CaptureInput {
  label: string
  viewport: string
  browser: string
  data: string
  login: string
}
export interface Frame extends CaptureInput {
  id: Id
  spaceId: Id
  /** mock은 격리 영역에서 실행하는 설계 시안, actual은 사용자가 제공한 실제 화면 캡처다. */
  kind: 'mock' | 'actual'
  versionId: Id | null
  captured: boolean
  width: number | null
  height: number | null
  createdAt: string
}
export interface PreviewFeedback {
  id: Id
  frameId: Id
  versionId: Id
  sessionId: Id | null
  text: string
  createdAt: string
}
export interface PreviewView {
  frames: Frame[]
  feedback: PreviewFeedback[]
}
export interface FrameComparison {
  verdict: keyof typeof frameVerdicts
  reason: string
  /** 같은 조건의 실제 캡처 둘에서만 계산한 변경 영역 */
  cells: { x: number; y: number; width: number; height: number }[]
  ratio: number
}
/** 탭 하나는 배치 전체에서 한 번만 열린다. `session`은 선택된 세션을 따르고 `session:<id>`는 그 세션에 고정된다. */
export type TabId = string
export interface Pane {
  id: Id
  tabs: TabId[]
  active: TabId
}
export type LayoutNode =
  | { kind: 'pane'; pane: Pane }
  | { kind: 'split'; direction: 'row' | 'column'; ratio: number; first: LayoutNode; second: LayoutNode }
export interface Layout {
  activeSpace: Id
  root: LayoutNode
  maximized: Id | null
}
export interface Bounds {
  width: number
  height: number
}
export type LayoutRequest = { mode: Mode; spaceId: Id } & (
  | { kind: 'restore'; bounds: Bounds }
  | { kind: 'save'; layout: Layout }
)
export interface LayoutBridge {
  request(input: LayoutRequest): Promise<Layout | null>
}
/** 기준 브랜치 대비 변경을 읽기 전용으로 보여 주는 화면의 자료 */
export interface DiffView extends ReviewScope {
  file: string
  patch: string
  truncated: boolean
}
