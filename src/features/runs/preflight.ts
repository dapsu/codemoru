import type { Guidance, RunStep } from '../../shared/contracts'

export function guidanceConflicts(items: Guidance[]) {
  const keys = new Map<string, string>()
  const conflicts = new Set<string>()
  for (const { text } of items)
    for (const line of text.split('\n')) {
      const rule = /^\s*([^=:]+?)\s*[:=]\s*(.+?)\s*$/.exec(line)
      if (!rule) continue
      const key = rule[1].toLowerCase()
      if (keys.has(key) && keys.get(key) !== rule[2]) conflicts.add(key)
      keys.set(key, rule[2])
    }
  return [...conflicts]
}
export function validDependencies(steps: RunStep[]) {
  const ids = new Set(steps.map((s) => s.id))
  if (ids.size !== steps.length) return false
  const pending = new Set(ids)
  while (pending.size) {
    const next = steps.find((t) => pending.has(t.id) && t.depends.every((d) => ids.has(d) && !pending.has(d)))
    if (!next) return false
    pending.delete(next.id)
  }
  return true
}
export function canDelegate(step: Pick<RunStep, 'role'>) {
  return step.role !== 'analyst'
}
export function sequence(steps: RunStep[]) {
  let previous: RunStep[] = []
  return steps.map((s, i) => {
    const prior = steps[i - 1]
    if (s.stage !== prior?.stage) previous = []
    const independent = s.stage === 'analysis' && s.role !== 'analyst'
    const deps =
      s.role === 'analyst' && previous.length
        ? previous
        : independent
          ? steps
              .slice(0, i)
              .filter((t) => t.stage !== s.stage)
              .slice(-1)
          : prior
            ? [prior]
            : []
    previous = [...previous, s]
    return { ...s, depends: deps.map((d) => d.id) }
  })
}
