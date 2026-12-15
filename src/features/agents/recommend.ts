import type { Stage, AgentChoice, Id, Mode } from '../../shared/contracts'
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
    skill: '',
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
