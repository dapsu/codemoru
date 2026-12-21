import type { Bounds, Id, Layout, LayoutNode, Pane, TabId } from '../../shared/contracts'

// 화면과 저장소 양쪽에서 쓰는 배치 계산이다. 입력을 바꾸지 않고 새 배치를 돌려준다.
export type Edge = 'center' | 'left' | 'right' | 'top' | 'bottom'
const minimum = { row: 280, column: 160 }
const tabPattern = /^(overview|session|diff|session:[A-Za-z0-9-]{1,64}|doc:[A-Za-z0-9-]{1,64})$/
const leaf = (id: Id, tabs: TabId[], active = tabs[0]): LayoutNode => ({ kind: 'pane', pane: { id, tabs, active } })
export const defaultLayout = (spaceId: Id): Layout => ({
  activeSpace: spaceId,
  root: leaf('p1', ['overview']),
  maximized: null
})
export function panes(layout: Pick<Layout, 'root'>): Pane[] {
  const walk = (node: LayoutNode): Pane[] =>
    node.kind === 'pane' ? [node.pane] : [...walk(node.first), ...walk(node.second)]
  return walk(layout.root)
}
export const visibleTabs = (layout: Layout) => panes(layout).map((p) => p.active)
export const hiddenTabs = (layout: Layout) => panes(layout).flatMap((p) => p.tabs.filter((t) => t !== p.active))
function map(node: LayoutNode, change: (pane: Pane) => Pane | null): LayoutNode | null {
  if (node.kind === 'pane') {
    const pane = change(node.pane)
    return pane && { kind: 'pane', pane }
  }
  const first = map(node.first, change),
    second = map(node.second, change)
  // 한쪽이 비면 남은 쪽이 그 자리를 채운다
  return first && second ? { ...node, first, second } : (first ?? second)
}
// shown은 방금 열거나 옮긴 탭이다. 그 탭이 최대화된 패널 밖에 놓였으면 가려지지 않도록 최대화를 푼다
function finish(layout: Layout, root: LayoutNode | null, shown?: TabId): Layout {
  const next = { ...layout, root: root ?? leaf('p1', ['overview']) }
  const all = panes(next)
  const kept = all.some((p) => p.id === layout.maximized) ? layout.maximized : null
  const holder = shown === undefined ? undefined : all.find((p) => p.tabs.includes(shown))
  return { ...next, maximized: holder && holder.id !== kept ? null : kept }
}
// 저장소가 받지 않는 배치(깊이·패널 수·탭 수 한도 초과)는 만들지 않는다. 화면과 저장된 배치가 어긋나지 않게 한다
const storable = (next: Layout, previous: Layout) => (parseLayout(next, next.activeSpace) ? next : previous)
const without = (pane: Pane, tab: TabId): Pane | null => {
  const index = pane.tabs.indexOf(tab)
  if (index < 0) return pane
  const tabs = pane.tabs.filter((t) => t !== tab)
  if (!tabs.length) return null
  return { ...pane, tabs, active: pane.active === tab ? tabs[Math.min(index, tabs.length - 1)] : pane.active }
}
function nextId(layout: Layout) {
  const used = new Set(panes(layout).map((p) => p.id))
  let n = 1
  while (used.has('p' + n)) n++
  return 'p' + n
}
export function openTab(layout: Layout, tab: TabId, paneId?: Id): Layout {
  const all = panes(layout)
  const holder = all.find((p) => p.tabs.includes(tab))
  const target = holder?.id ?? all.find((p) => p.id === paneId)?.id ?? all[0].id
  return storable(
    finish(
      layout,
      map(layout.root, (p) =>
        p.id === target ? { ...p, tabs: p.tabs.includes(tab) ? p.tabs : [...p.tabs, tab], active: tab } : p
      ),
      tab
    ),
    layout
  )
}
export function closeTab(layout: Layout, tab: TabId): Layout {
  const root = map(layout.root, (p) => without(p, tab))
  return finish(layout, root)
}
export function moveTab(layout: Layout, tab: TabId, paneId: Id, edge: Edge): Layout {
  const all = panes(layout)
  const source = all.find((p) => p.tabs.includes(tab)),
    target = all.find((p) => p.id === paneId)
  if (!source || !target) return layout
  if (source.id === target.id && (edge === 'center' || source.tabs.length === 1)) return layout
  const fresh = nextId(layout)
  function place(node: LayoutNode): LayoutNode | null {
    if (node.kind === 'split') {
      const first = place(node.first),
        second = place(node.second)
      return first && second ? { ...node, first, second } : (first ?? second)
    }
    let pane: Pane | null = node.pane.id === source!.id ? without(node.pane, tab) : node.pane
    if (node.pane.id !== target!.id) return pane && { kind: 'pane', pane }
    if (edge === 'center') {
      pane = { ...node.pane, tabs: [...node.pane.tabs, tab], active: tab }
      return { kind: 'pane', pane }
    }
    const added = leaf(fresh, [tab])
    const kept: LayoutNode = { kind: 'pane', pane: pane! }
    const before = edge === 'left' || edge === 'top'
    return {
      kind: 'split',
      direction: edge === 'left' || edge === 'right' ? 'row' : 'column',
      ratio: 0.5,
      first: before ? added : kept,
      second: before ? kept : added
    }
  }
  return storable(finish(layout, place(layout.root), tab), layout)
}
export function resize(layout: Layout, path: ('first' | 'second')[], ratio: number): Layout {
  function change(node: LayoutNode, rest: typeof path): LayoutNode {
    if (node.kind !== 'split') return node
    if (!rest.length) return { ...node, ratio: Math.min(0.95, Math.max(0.05, ratio)) }
    return { ...node, [rest[0]]: change(node[rest[0]], rest.slice(1)) }
  }
  let node = layout.root
  for (const step of path) {
    if (node.kind !== 'split') return layout
    node = node[step]
  }
  return node.kind === 'split' ? { ...layout, root: change(layout.root, path) } : layout
}
// 없어진 세션과 문서의 탭을 정리하고, 지금 창 크기에서 양쪽이 최소 크기를 지키도록 비율을 고친다.
export function normalize(layout: Layout, known: { sessions: Id[]; docs: Id[]; bounds?: Bounds }): Layout {
  let next = layout
  for (const tab of panes(layout).flatMap((p) => p.tabs)) {
    const [kind, id] = tab.split(':')
    if (kind === 'session' && id && !known.sessions.includes(id)) next = closeTab(next, tab)
    if (kind === 'doc' && !known.docs.includes(id)) {
      // 개요가 어디에도 없을 때만 그 자리를 개요로 바꾼다. 탭은 한 번만 열린다
      const open = panes(next).some((p) => p.tabs.includes('overview'))
      next = open
        ? closeTab(next, tab)
        : finish(
            next,
            map(next.root, (p) =>
              p.tabs.includes(tab)
                ? { ...p, tabs: p.tabs.map((t) => (t === tab ? 'overview' : t)), active: p.active === tab ? 'overview' : p.active }
                : p
            )
          )
    }
  }
  const { bounds } = known
  if (!bounds) return next
  function fit(node: LayoutNode, size: Bounds): LayoutNode {
    if (node.kind === 'pane') return node
    const row = node.direction === 'row'
    const total = row ? size.width : size.height,
      least = minimum[node.direction]
    const ratio = total < least * 2 ? 0.5 : Math.min(1 - least / total, Math.max(least / total, node.ratio))
    const part = (share: number): Bounds =>
      row ? { width: size.width * share, height: size.height } : { width: size.width, height: size.height * share }
    return { ...node, ratio, first: fit(node.first, part(ratio)), second: fit(node.second, part(1 - ratio)) }
  }
  return { ...next, root: fit(next.root, bounds) }
}
// 저장소나 화면에서 온 값을 배치로 받아들이기 전에 모양을 확인한다.
export function parseLayout(value: unknown, spaceId: Id): Layout | null {
  const seen = { panes: new Set<string>(), tabs: new Set<string>() }
  function node(input: unknown, depth: number): LayoutNode | null {
    if (!input || typeof input !== 'object' || depth > 8) return null
    const item = input as Record<string, unknown>
    if (item.kind === 'pane') {
      const pane = item.pane as Record<string, unknown> | null
      if (!pane || typeof pane !== 'object' || typeof pane.id !== 'string' || !/^p\d{1,4}$/.test(pane.id)) return null
      const tabs = pane.tabs
      if (
        seen.panes.has(pane.id) ||
        !Array.isArray(tabs) ||
        !tabs.length ||
        tabs.length > 30 ||
        !tabs.every((t): t is string => typeof t === 'string' && tabPattern.test(t) && !seen.tabs.has(t)) ||
        new Set(tabs).size !== tabs.length ||
        typeof pane.active !== 'string' ||
        !tabs.includes(pane.active)
      )
        return null
      seen.panes.add(pane.id)
      for (const t of tabs) seen.tabs.add(t)
      return leaf(pane.id, [...tabs], pane.active)
    }
    if (
      item.kind !== 'split' ||
      (item.direction !== 'row' && item.direction !== 'column') ||
      typeof item.ratio !== 'number' ||
      !(item.ratio >= 0.05 && item.ratio <= 0.95)
    )
      return null
    const first = node(item.first, depth + 1),
      second = node(item.second, depth + 1)
    return first && second
      ? { kind: 'split', direction: item.direction, ratio: item.ratio, first, second }
      : null
  }
  if (!value || typeof value !== 'object') return null
  const input = value as Record<string, unknown>
  const root = input.activeSpace === spaceId ? node(input.root, 0) : null
  if (!root || seen.panes.size > 12) return null
  const maximized = typeof input.maximized === 'string' && seen.panes.has(input.maximized) ? input.maximized : null
  return { activeSpace: spaceId, root, maximized }
}
