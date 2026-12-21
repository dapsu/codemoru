import { randomUUID } from 'node:crypto'
import {
  permissions,
  providerNames,
  type RoleDefault,
  type AgentChoice,
  type AgentLibrary,
  type AgentRole,
  type Permission
} from '../../shared/contracts'
import type { Store } from '../../main/storage/open'
import { skillOptions } from './recommend'
const builtins: AgentRole[] = [
  ['service-research', '서비스 조사', '서비스 사례와 출처를 구분하세요.'],
  ['technical-research', '기술 조사', '기술 제약과 불확실한 근거를 정리하세요.'],
  ['source-review', '자료 검토', '선택 자료의 근거와 누락을 검토하세요.'],
  ['analyst', '분석가', '조사 결과에서 요구사항과 인수 조건을 종합하세요.'],
  ['designer', '설계자', '대안과 구현 비용을 비교해 설계하세요.'],
  ['ui-preview', '시안 제작', '화면 배치와 상호작용을 설계하세요.'],
  ['implementer', '구현자', '요청 범위의 최소 변경을 제시하세요.'],
  ['tester', '테스트 담당', '경계 조건과 회귀 테스트를 설계하세요.'],
  ['spec-review', '요구사항 검토', '요구사항 누락과 모순을 근거와 함께 찾으세요.'],
  ['quality-review', '품질 검토', '회귀 위험과 코드 품질을 검토하세요.'],
  ['ui-review', 'UI 검토', '사용 흐름과 접근성을 검토하세요.'],
  ['performance-review', '성능 검토', '변경이 응답 시간과 자원 사용에 주는 영향을 근거와 함께 검토하세요.'],
  ['security-review', '보안 검토', '입력 검증, 권한, 비밀 정보 노출 위험을 근거와 함께 검토하세요.']
].map(([id, name, instructions]) => ({
  id,
  name,
  instructions,
  tools: id === 'implementer' ? ['conversation', 'references', 'write'] : ['conversation', 'references']
}))
export function library(store: Store) {
  const { db } = store
  function list(): AgentLibrary {
    const roles = db
      .prepare('SELECT * FROM agent_roles ORDER BY rowid')
      .all()
      .map((r) => ({ ...r, tools: JSON.parse(String(r.tools)) }) as unknown as AgentRole)
    const presets = db
      .prepare('SELECT * FROM agent_presets ORDER BY rowid')
      .all()
      .map((r) => ({ name: String(r.name), choices: JSON.parse(String(r.choices)) }))
    const defaults: Record<string, RoleDefault> = Object.fromEntries(
      db
        .prepare('SELECT * FROM role_defaults')
        .all()
        .map((r) => [r.role, JSON.parse(String(r.settings))])
    )
    return {
      roles: [...builtins, ...roles].map((r) =>
        defaults[r.id] ? { ...r, tools: defaults[r.id].tools, instructions: defaults[r.id].instructions } : r
      ),
      defaults,
      presets
    }
  }
  function create(name: string, instructions: string, tools: Permission[]) {
    if (
      !name.trim() ||
      name.length > 60 ||
      !instructions.trim() ||
      instructions.length > 4000 ||
      !Array.isArray(tools) ||
      !tools.length ||
      tools.some((t) => !Object.hasOwn(permissions, t)) ||
      list().roles.some((r) => r.name === name.trim())
    )
      throw new Error('deny')
    const id = randomUUID()
    db.prepare('INSERT INTO agent_roles VALUES(?,?,?,?)').run(
      id,
      name.trim(),
      instructions,
      JSON.stringify(tools)
    )
    return id
  }
  function setDefault(input: RoleDefault) {
    const { role, instructions, tools, provider, model, skill } = input
    if (
      !list().roles.some((r) => r.id === role) ||
      !instructions.trim() ||
      instructions.length > 4000 ||
      !Array.isArray(tools) ||
      !tools.length ||
      tools.some((t) => !Object.hasOwn(permissions, t)) ||
      !Object.hasOwn(providerNames, provider) ||
      !/^[A-Za-z0-9_.:-]{0,120}$/.test(model) ||
      typeof skill !== 'string' ||
      skill.length > 300
    )
      throw new Error('deny')
    db.prepare('INSERT OR REPLACE INTO role_defaults VALUES (?,?)').run(
      role,
      JSON.stringify({ role, instructions, tools, provider, model, skill })
    )
  }
  function validate(c: AgentChoice, settings = false) {
    const role = list().roles.find((r) => r.id === c.role)
    const skill = skillOptions([], store.mode).find((s) => s.key === c.skill && !s.reason)
    if (
      !role ||
      !role.tools.includes(c.permission) ||
      !Object.hasOwn(providerNames, c.provider) ||
      typeof c.model !== 'string' ||
      !/^[A-Za-z0-9_.:-]{0,120}$/.test(c.model) ||
      typeof c.skill !== 'string' ||
      (c.skill && !skill && !(settings && /^superpowers:[\w-]+:[\w.+-]+:[a-f0-9]{64}$/.test(c.skill)))
    )
      throw new Error('deny')
    return { role, skill }
  }
  function save(name: string, choices: AgentChoice[]) {
    if (!name.trim() || name.length > 60 || !choices.length || choices.length > 20) throw new Error('deny')
    const copy = choices.map((c) => {
      validate(c, true)
      const { role, provider, model, permission, skill } = c
      return { role, provider, model, permission, skill }
    })
    db.prepare('INSERT OR REPLACE INTO agent_presets VALUES(?,?)').run(name.trim(), JSON.stringify(copy))
  }
  return { list, create, save, validate, setDefault }
}
