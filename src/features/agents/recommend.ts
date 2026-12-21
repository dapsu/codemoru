import type {
  RequestIntent,
  SkillPicks,
  SkillSelection,
  SkillOption,
  AgentLibrary,
  Stage,
  AgentChoice,
  Id,
  Mode
} from '../../shared/contracts'
export function recommend(stage: Stage, ui: boolean, refs: Id[]): AgentChoice[] {
  const roles = {
    analysis: [
      'service-research',
      'technical-research',
      ...(refs.length ? ['source-review'] : []),
      'analyst'
    ],
    design: ['designer', ...(ui ? ['ui-preview'] : []), 'spec-review'],
    implementation: ['implementer', 'tester', 'quality-review'],
    review: ['spec-review', 'quality-review', ...(ui ? ['ui-review'] : [])]
  }
  return roles[stage].map((role) => ({
    role,
    provider: 'codex',
    model: '',
    skill: mapped(role, false),
    permission: refs.length ? 'references' : 'conversation'
  }))
}
const procedures = {
  brainstorming: '요구사항을 확인하고 대안별 장단점과 미결 질문을 정리하세요.',
  'writing-plans': '작업을 의존성 순서로 나누고 각 검증 방법을 포함하세요.',
  'subagent-driven-development': '',
  'test-driven-development': '실패할 테스트와 최소 구현, 재검증 순서를 제시하세요.',
  'systematic-debugging': '재현 조건과 근거를 확인한 뒤 원인과 해결책을 구분하세요.',
  'verification-before-completion': '검증 근거와 미실행 항목을 구분하고 확인된 결과만 보고하세요.'
}
export function skillOptions(skills: string[], mode: Mode) {
  return Object.entries(procedures).flatMap(([name, instructions]) => {
    const found = skills.some((s) => s === 'superpowers:' + name || s === name)
    const reason = !instructions
      ? '중첩 위임 차단'
      : !found
        ? '제공사 지원 미확인'
        : mode === 'live'
          ? '외부 스킬 실행 권한 제한'
          : '데모에서 외부 실행 불가'
    return [
      {
        key: 'superpowers:' + name,
        name,
        source: 'Superpowers',
        version: '버전 미확인',
        reason,
        instructions: ''
      },
      ...(instructions
        ? [{ key: 'local:1:' + name, name, source: 'CodeMoru', version: 'v1', reason: '', instructions }]
        : [])
    ]
  })
}
function mapped(role: string, debug: boolean) {
  const names: Record<string, string> = {
    'technical-research': debug ? 'systematic-debugging' : '',
    analyst: 'brainstorming',
    designer: 'writing-plans',
    implementer: 'test-driven-development',
    tester: 'test-driven-development',
    'quality-review': 'verification-before-completion',
    'spec-review': 'verification-before-completion',
    'ui-review': 'verification-before-completion',
    'performance-review': 'verification-before-completion',
    'security-review': 'verification-before-completion'
  }
  return names[role] ? 'local:1:' + names[role] : ''
}
export function resolveSkill(
  role: Id,
  intent: RequestIntent,
  picks: SkillPicks,
  options: Pick<SkillOption, 'key' | 'reason'>[]
): SkillSelection {
  const sources = [
    ['이번 지정', picks.request],
    ['프리셋', picks.preset],
    ['역할 기본값', picks.user],
    ['업무 추천', mapped(role, intent.debug)]
  ] as const
  const [source, key] = sources.find(([, k]) => k !== undefined && k !== 'auto')!
  if (!key)
    return {
      key: '',
      available: true,
      reason: source === '업무 추천' ? '역할 지침만 적용' : source + ' · 스킬 없음'
    }
  const option = options.find((o) => o.key === key)
  if (!option || option.reason)
    return {
      key,
      available: false,
      reason: option?.reason || '이전 스킬을 확인할 수 없습니다. 다시 선택하세요.'
    }
  return {
    key,
    available: true,
    reason: source + ' · ' + (key.split(':')[2] && key.startsWith('local:') ? key.split(':')[2] : '설치 스킬')
  }
}
export function defaultsFor(c: AgentChoice, library: AgentLibrary | undefined, debug = false): AgentChoice {
  const setting = library?.defaults[c.role]
  const tools = library?.roles.find((r) => r.id === c.role)?.tools
  return {
    ...c,
    provider: setting?.provider ?? c.provider,
    model: setting?.model ?? c.model,
    permission: tools && !tools.includes(c.permission) ? tools[0] : c.permission,
    skill: setting && setting.skill !== 'auto' ? setting.skill : mapped(c.role, debug)
  }
}
