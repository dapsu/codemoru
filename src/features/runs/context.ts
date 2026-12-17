import { guidanceConflicts, validDependencies } from './preflight'
import type { Store } from '../../main/storage/open'
import {
  guidanceScopes,
  stages,
  type Guidance,
  type Id,
  type RunPlan,
  type RunRecord,
  type RunTask
} from '../../shared/contracts'
import { versions } from '../artifacts/versions'
import { library } from '../agents/library'
import { authorize } from '../access/policy'

export function guidance(store: Store, spaceId: Id) {
  const { db } = store
  const space = db.prepare('SELECT * FROM spaces WHERE id=?').get(spaceId)
  if (!space) throw new Error('deny')
  const owners = { personal: 'local', project: space.projectId, group: space.groupId, space: spaceId }
  function list() {
    return (Object.keys(owners) as Guidance['scope'][])
      .filter((s) => owners[s])
      .map((scope) => ({
        scope,
        text: String(
          db.prepare('SELECT text FROM guidance WHERE scope=? AND owner=?').get(scope, owners[scope])?.text ??
            ''
        )
      }))
  }
  function save(items: Guidance[]) {
    store.transaction(() => {
      for (const { scope, text } of items) {
        if (!Object.hasOwn(owners, scope) || !owners[scope] || typeof text !== 'string' || text.length > 4000)
          throw new Error('deny')
        db.prepare('INSERT OR REPLACE INTO guidance VALUES(?,?,?)').run(scope, owners[scope], text)
      }
    })
  }
  return { list, save }
}
export function validatePlan(store: Store, plan: RunPlan, canWrite = false, allowInstalled = false) {
  const space = store.db.prepare('SELECT * FROM spaces WHERE id=? AND archived=0').get(plan.spaceId)
  if (!space || !Object.hasOwn(stages, plan.stage) || !plan.steps.length || plan.steps.length > 20)
    throw new Error('deny')
  const treeId = space.worktreeId as Id | null
  const scopes = guidance(store, plan.spaceId).list()
  for (const { scope, text } of plan.guidance) {
    if (!scopes.some((g) => g.scope === scope) || typeof text !== 'string' || text.length > 4000)
      throw new Error('deny')
  }
  if (guidanceConflicts(plan.guidance).length) throw new Error('conflict')
  if ((plan.refs.length || plan.decisions.length) && plan.steps.every((s) => s.permission === 'conversation'))
    throw new Error('deny')
  const docs = versions(store).list(plan.spaceId)
  for (const id of [...plan.refs, ...plan.decisions]) {
    const v = docs.find((v) => v.id === id)
    if (!v || (v.kind === 'decision') !== plan.decisions.includes(id)) throw new Error('deny')
  }
  if (!validDependencies(plan.steps)) throw new Error('cycle')
  const lead = plan.steps.find((t) => t.mode === 'single') ?? plan.steps[0]
  const agents = library(store)
  const roles = plan.steps.map((s) => {
    if (
      !s.id ||
      (s.stage !== undefined && !Object.hasOwn(stages, s.stage)) ||
      !s.text.trim() ||
      s.text.length > 12000 ||
      !['single', 'delegated'].includes(s.mode) ||
      (store.mode === 'demo' ? s.route !== 'demo' : !['subscription', 'api'].includes(s.route)) ||
      (s.mode === 'single' &&
        (s.provider !== lead.provider || s.route !== lead.route || s.model !== lead.model))
    )
      throw new Error('configuration')
    if (
      s.permission === 'write' &&
      (!canWrite || authorize({ kind: 'write', worktreeId: treeId }) !== 'allow')
    )
      throw new Error('deny')
    return agents.validate(s, allowInstalled)
  })
  return { roles, treeId, lead }
}
export function prompt(store: Store, run: RunRecord, t: RunTask) {
  const { plan } = run
  const parts = [
    stages[t.step.stage ?? plan.stage] + ' · ' + t.role.name,
    t.role.instructions,
    t.procedure,
    '중첩 위임, 자동 커밋, 명령 실행 금지.',
    ...plan.guidance.filter((g) => g.text).map((g) => guidanceScopes[g.scope] + ' 지침\n' + g.text)
  ]
  if (t.step.permission !== 'conversation') {
    const docs = versions(store)
    for (const id of [...plan.decisions, ...plan.refs]) {
      const v = docs.get(id)
      parts.push(
        '[' +
          v.topic +
          ' / ' +
          v.title +
          ' v' +
          v.number +
          (v.kind === 'decision' ? ' · 사용자 결정' : '') +
          ']\n' +
          v.body
      )
    }
  }
  for (const id of t.step.depends) {
    const source = run.tasks.find((r) => r.step.id === id)!
    parts.push(source.role.name + ' 결과\n' + source.result)
  }
  parts.push('요청\n' + t.text)
  return parts.filter(Boolean).join('\n\n')
}
