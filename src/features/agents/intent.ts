import { stages, type Stage, type RequestIntent } from '../../shared/contracts'
const verbs: Record<string, Stage> = {
  분석: 'analysis',
  조사: 'analysis',
  디버깅: 'analysis',
  설계: 'design',
  기획: 'design',
  구현: 'implementation',
  개발: 'implementation',
  수정: 'implementation',
  추가: 'implementation',
  리뷰: 'review',
  검토: 'review',
  review: 'review',
  implement: 'implementation',
  design: 'design',
  analyze: 'analysis'
}
export function classifyRequest(text: string, choice: 'auto' | 'chat' | Stage = 'auto'): RequestIntent {
  const request = text
    .replace(/```[\s\S]*?(?:```|(?![\s\S]))|^ *>.*$|`[^`\n]*`|“[^”]*”|"[^"]*"|‘[^’]*’|'[^'\n]*'/gm, ' ')
    .trim()
    .toLowerCase()
  const ui = /(?:\bui\b|화면|디자인|레이아웃|버튼|모달)/i.test(
    request.replace(/(?:ui|화면)\s*(?:변경)?\s*(?:없이|제외)/g, '')
  )
  const debug = /원인|오류|재현|버그|디버깅|실패/.test(request)
  const result = (kind: RequestIntent['kind'], reason: string, steps: Stage[] = []): RequestIntent => ({
    kind,
    reason,
    stages: steps,
    ui,
    debug
  })
  if (choice === 'chat') return result('chat', '일반 대화 선택')
  if (Object.hasOwn(stages, choice)) return result('work', '직접 선택한 업무', [choice as Stage])
  const tasks = new Set<Stage>(),
    excluded = new Set<Stage>()
  let exclusive = false
  let grouped: Stage[] = []
  for (const m of request.matchAll(
    /분석|조사|디버깅|설계|기획|구현|개발|수정|추가|리뷰|검토|\b(?:review|implement|design|analyze)\b/g
  )) {
    const stage = verbs[m[0]],
      tail = request.slice(m.index! + m[0].length).trimStart()
    if (/^(?:및|와|과|,|·)\s*(?:분석|설계|구현|리뷰|조사|검토)/.test(tail)) {
      grouped.push(stage)
      continue
    }
    const group = [...grouped, stage]
    grouped = []
    if (/^(?:은|는|을|를)?\s*(?:하지\s*(?:마|말|않)|제외|없이|금지|빼고)/.test(tail)) {
      group.forEach((t) => excluded.add(t))
      continue
    }
    if (/^(?:만|을|를|도)?\s*해\s*(?:도|달라|야|서\s*뭐|주면|줄\s*수\s*있다는)/.test(tail)) continue
    const only = tail.startsWith('만')
    const direct =
      /^(?:만|을|를|도)?\s*(?:좀\s*)?(?:해|하라|하고|한 뒤|한 후|해서|하자|해주세요|하시오|부탁|진행|요청)/.test(
        tail
      )
    if (
      !direct &&
      !(only && /^만[.!]?$/.test(tail)) &&
      !(/^[a-z]+$/.test(m[0]) && /^(?:please )?$/.test(request.slice(0, m.index)))
    )
      continue
    exclusive ||= only
    group.forEach((t) => tasks.add(t))
  }
  if ((exclusive && tasks.size > 1) || [...tasks].some((t) => excluded.has(t)))
    return result('clarify', '요청한 업무 범위가 서로 겹칩니다.')
  if (tasks.size)
    return result('work', [...tasks].map((t) => stages[t]).join(' → ') + ' 요청을 확인했습니다.', [...tasks])
  if (/봐\s*줘|살펴\s*봐|처리해|알아서\s*해/.test(request))
    return result('clarify', '어떤 작업을 원하는지 선택하세요.')
  return result('chat', '일반 질문')
}
