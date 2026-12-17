import type { Store } from '../../main/storage/open'
import type { Id, RunStep, SkillOption, RunConsent } from '../../shared/contracts'
import type { skillCatalog } from '../agents/skills'
import type { NativeCall } from '../providers/adapter'
import { validatePlan } from './context'
import { prepareRun, type proposals } from './proposal'
import type { scheduler } from './scheduler'
import { sessions, active } from '../sessions/events'

type Catalog = ReturnType<typeof skillCatalog>
export async function applySkill(catalog: Catalog, step: RunStep, skill: SkillOption) {
  const { option, body } = catalog.resolve(step.provider, step.route, step.model, step.skill)
  if (JSON.stringify(option) !== JSON.stringify(skill) || option.requires.length)
    throw new Error('skillChanged')
  return {
    body: option.method === 'instructions' ? body : '',
    native: option.method === 'native' ? option : undefined,
    evidence:
      option.method === 'builtin'
        ? '내장 절차 적용'
        : option.method === 'instructions'
          ? '설치 원본 지침 적용'
          : '제공사 직접 호출'
  }
}
export async function invokeNative(
  call: NativeCall,
  input: Pick<Parameters<NativeCall>[0], 'turnId' | 'digest' | 'name' | 'signal'>
) {
  input.signal.throwIfAborted()
  const result = await call({ ...input, allowDelegation: false, tools: [] })
  input.signal.throwIfAborted()
  if (
    result.status !== 'completed' ||
    !result.invocationId ||
    result.turnId !== input.turnId ||
    result.digest !== input.digest ||
    typeof result.text !== 'string'
  )
    throw new Error('unverified')
  return result
}

export function confirmations(
  store: Store,
  catalog: Catalog,
  pending: ReturnType<typeof proposals>,
  runs: ReturnType<typeof scheduler>
) {
  const repo = sessions(store)
  return async function confirmRun(requestId: Id, revision: number, scope: RunConsent): Promise<Id> {
    const { spaceId, sourceId } = scope
    const prior = store.db.prepare('SELECT * FROM run_requests WHERE requestId=?').get(requestId)
    if (prior) {
      if (prior.revision !== revision || prior.spaceId !== spaceId || prior.sourceId !== (sourceId ?? null))
        throw new Error('stale')
      return String(prior.runId)
    }
    const p = pending.get(requestId, revision)
    if (p.plan.spaceId !== spaceId || p.plan.sourceId !== sourceId || p.issues.length)
      throw new Error('stale')
    if (sourceId) {
      const source = repo.get(sourceId)
      if (
        source.role !== 'free' ||
        source.spaceId !== spaceId ||
        active(source.status) ||
        source.status === 'interrupted' ||
        store.db.prepare('SELECT id FROM selected_session WHERE spaceId=?').get(spaceId)?.id !== sourceId
      )
        throw new Error('stale')
    }
    const delegated = p.plan.steps.filter((s) => s.mode === 'delegated').map((s) => s.id)
    if (JSON.stringify(delegated) !== JSON.stringify(scope.delegated ?? [])) throw new Error('deny')
    const plan = prepareRun(p, delegated)
    const { roles } = validatePlan(store, plan, false, true)
    for (const [i, step] of plan.steps.entries()) {
      if (JSON.stringify(roles[i].role) !== JSON.stringify(p.roles[i])) throw new Error('changed')
      if (step.route === 'api' && scope.paid !== true) throw new Error('deny')
      const skill = p.skills[i]
      if (skill) {
        if (skill.method !== 'builtin' && scope.external !== true) throw new Error('deny')
        if (
          JSON.stringify(skill) !==
          JSON.stringify(catalog.resolve(step.provider, step.route, step.model, step.skill).option)
        )
          throw new Error('skillChanged')
      }
      step.application = skill ?? undefined
    }
    plan.requestId = requestId
    plan.sourceText = p.text
    if (sourceId) plan.sourceTurnId = repo.get(sourceId).turnId
    const id = await runs.startRun(plan, (runId) => {
      if (sourceId) repo.draft(sourceId, '', repo.get(sourceId).model)
      store.db
        .prepare('INSERT INTO run_requests VALUES(?,?,?,?,?)')
        .run(requestId, revision, spaceId, sourceId ?? null, runId)
    })
    pending.cancel(requestId, revision)
    return id
  }
}
