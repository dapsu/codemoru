import { randomUUID } from 'node:crypto'
import type { Store } from '../../main/storage/open'
import type {
  Id,
  ProposalInput,
  RunPlan,
  RunProposal,
  RequestIntent,
  RunStep,
  SkillOption
} from '../../shared/contracts'
import { classifyRequest } from '../agents/intent'
import { library } from '../agents/library'
import { recommend, defaultsFor } from '../agents/recommend'
import type { skillCatalog } from '../agents/skills'
import { versions } from '../artifacts/versions'
import { sessions } from '../sessions/events'
import { guidance, validatePlan } from './context'
import { canDelegate, sequence } from './preflight'

export function prepareRun(proposal: RunProposal, delegatedIds: Id[]): RunPlan {
  if (delegatedIds.some((id) => !proposal.eligible.includes(id))) throw new Error('deny')
  return {
    ...proposal.plan,
    steps: proposal.plan.steps.map((s) => ({
      ...s,
      mode: delegatedIds.includes(s.id) ? 'delegated' : 'single'
    }))
  }
}
export function proposals(
  store: Store,
  catalog: ReturnType<typeof skillCatalog>,
  validate?: (s: RunStep) => void
) {
  const pending = new Map<Id, { data: RunProposal; expires: number }>()
  const agents = library(store)
  function get(id: Id, revision: number) {
    const item = pending.get(id)
    if (!item || item.data.revision !== revision || item.expires < Date.now()) throw new Error('expired')
    return structuredClone(item.data)
  }
  function cancel(id: Id, revision: number) {
    if (pending.get(id)?.data.revision === revision) pending.delete(id)
  }
  function invalidate(sourceId?: Id) {
    for (const [id, { data }] of pending) if (!sourceId || data.plan.sourceId === sourceId) pending.delete(id)
  }
  function stage(plan: RunPlan, text: string, intent: RequestIntent, id: Id = randomUUID(), revision = 1) {
    plan = {
      spaceId: plan.spaceId,
      stage: plan.stage,
      sourceId: plan.sourceId,
      refs: plan.refs,
      decisions: plan.decisions,
      guidance: plan.guidance.map(({ scope, text }) => ({ scope, text })),
      steps: plan.steps.map(
        ({ id, stage, provider, permission, model, role, skill, depends, text, route, mode }) => ({
          id,
          stage,
          provider,
          permission,
          model,
          role,
          skill,
          depends,
          text,
          route,
          mode
        })
      )
    }
    if (!plan.steps.length || plan.steps.length > 20 || !text.trim()) throw new Error('configuration')
    if (plan.sourceId && sessions(store).get(plan.sourceId).spaceId !== plan.spaceId) throw new Error('deny')
    const available = agents.list().roles
    const roles = plan.steps.map((s) => {
      const role = available.find((r) => r.id === s.role)
      if (!role) throw new Error('deny')
      return role
    })
    const issues: string[] = []
    const skills = plan.steps.map((s, i): SkillOption | null => {
      if (!canDelegate(s) && s.mode === 'delegated') issues.push('분석가 종합은 대표 세션에서만 실행합니다.')
      try {
        validate?.(s)
      } catch {
        issues.push(roles[i].name + ' · 제공사 연결과 모델을 확인하세요.')
      }
      if (!s.skill) return null
      try {
        return catalog.resolve(s.provider, s.route, s.model, s.skill).option
      } catch {
        issues.push(roles[i].name + ' · 스킬을 다시 선택하세요.')
        return null
      }
    })
    try {
      validatePlan(store, plan, false, true)
    } catch (e) {
      const code = e instanceof Error ? e.message : ''
      issues.push(
        code === 'cycle'
          ? '순환 의존성을 해제하세요.'
          : code === 'conflict'
            ? '범위별 지침이 충돌합니다.'
            : code === 'configuration'
              ? '대표 세션의 연결과 요청을 확인하세요.'
              : '자료와 역할의 실행 권한을 확인하세요.'
      )
    }
    const data: RunProposal = {
      id,
      revision,
      plan,
      text,
      intent,
      roles,
      skills,
      issues,
      eligible: plan.steps.filter(canDelegate).map((s) => s.id),
      calls: plan.steps.length
    }
    for (const [key, item] of pending) if (item.expires < Date.now()) pending.delete(key)
    pending.set(id, { data: structuredClone(data), expires: Date.now() + 15 * 60 * 1000 })
    return data
  }
  function revise(id: Id, revision: number, plan: RunPlan) {
    const prev = get(id, revision)
    if (prev.plan.spaceId !== plan.spaceId || prev.plan.sourceId !== plan.sourceId) throw new Error('deny')
    return stage(plan, plan.sourceText ?? prev.text, prev.intent, id, revision + 1)
  }
  async function propose(input: ProposalInput) {
    const { spaceId, sourceId, text, provider, route, model, refs } = input
    const intent = classifyRequest(text, input.choice)
    if (intent.kind !== 'work') throw new Error('configuration')
    if (input.ui !== undefined) intent.ui = input.ui
    const lib = agents.list(),
      docs = versions(store).list(spaceId)
    const decisions = refs.filter((id) => docs.some((v) => v.id === id && v.kind === 'decision'))
    const steps: RunStep[] = []
    for (const stage of intent.stages) {
      const choices = recommend(stage, intent.ui, refs)
      for (const choice of choices) {
        if (choice.role === 'service-research' && intent.debug && !/사례|서비스 조사/.test(text)) continue
        const c = defaultsFor(choice, lib, intent.debug)
        steps.push({
          ...c,
          provider,
          model,
          route,
          stage,
          id: String(steps.length + 1),
          mode: 'single',
          text,
          depends: []
        })
      }
    }
    return stage(
      {
        stage: intent.stages.at(-1)!,
        spaceId,
        sourceId,
        steps: sequence(steps),
        guidance: guidance(store, spaceId).list(),
        refs: refs.filter((id) => !decisions.includes(id)),
        decisions
      },
      text,
      intent
    )
  }
  return { get, stage, propose, revise, cancel, invalidate }
}
