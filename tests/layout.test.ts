import { expect, test } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { versions } from '../src/features/artifacts/versions'
import { sessions } from '../src/features/sessions/events'
import { layouts } from '../src/features/layout/store'
import {
  closeTab,
  defaultLayout,
  hiddenTabs,
  moveTab,
  normalize,
  openTab,
  panes,
  parseLayout,
  resize,
  visibleTabs
} from '../src/features/layout/panes'
import { tempDir } from './temp'

const bounds = { width: 1200, height: 800 }

test('restoreWithoutCrossSpaceLeak', () => {
  const root = tempDir()
  const store = openStore('demo', root)
  const repo = sessions(store)
  const spaceA = 'filter',
    spaceB = 'stats'
  const a = repo.create(spaceA, 'codex', '필터 대화'),
    b1 = repo.create(spaceB, 'codex', '통계 대화'),
    b2 = repo.create(spaceB, 'claude', '통계 검토')
  const draftA = '필터 초안',
    draftB = '통계 초안'
  repo.draft(a.id, draftA, '')
  repo.draft(b1.id, draftB, '')
  repo.draft(b2.id, '검토 초안', '')
  const docB = versions(store).createDocument(spaceB, '본문', { title: '통계 분석' })
  const board = layouts(store)

  // 두 세션을 나란히 연 B의 배치와, 한 세션만 연 A의 배치를 따로 저장한다
  let layoutB = openTab(defaultLayout(spaceB), 'session:' + b1.id)
  layoutB = moveTab(layoutB, 'session:' + b1.id, panes(layoutB)[0].id, 'right')
  layoutB = openTab(layoutB, 'session:' + b2.id, panes(layoutB)[1].id)
  layoutB = moveTab(layoutB, 'session:' + b2.id, panes(layoutB)[1].id, 'bottom')
  layoutB = openTab(layoutB, 'doc:' + docB, panes(layoutB)[0].id)
  layoutB = openTab(layoutB, 'overview')
  board.saveLayout(spaceB, layoutB)
  board.saveLayout(spaceA, openTab(defaultLayout(spaceA), 'session:' + a.id))
  store.close()

  const reopened = openStore('demo', root)
  const layout = layouts(reopened).restoreLayout(spaceB, bounds)
  const activeTab = visibleTabs(layout)[0]
  const visibleDraft = sessions(reopened).get(visibleTabs(layout)[1].slice('session:'.length)).draft
  expect(layout.activeSpace).toBe(spaceB)
  expect(visibleDraft).toBe(draftB)
  expect(hiddenTabs(layout)).not.toContain(activeTab)
  expect(visibleTabs(layout)).toEqual(['overview', 'session:' + b1.id, 'session:' + b2.id])
  expect(hiddenTabs(layout)).toEqual(['doc:' + docB])
  const tabs = panes(layout).flatMap((p) => p.tabs)
  expect(tabs).not.toContain('session:' + a.id)
  expect(sessions(reopened).get(a.id).draft).toBe(draftA)

  // 다른 스페이스의 세션이나 문서를 가리키는 배치는 받아도 그 탭을 버린다
  const foreign = openTab(openTab(defaultLayout(spaceB), 'session:' + a.id), 'doc:unknown')
  const other = layouts(reopened)
  other.saveLayout(spaceB, foreign)
  expect(panes(other.restoreLayout(spaceB, bounds)).flatMap((p) => p.tabs)).toEqual(['overview'])
  expect(() => other.saveLayout(spaceB, { ...foreign, activeSpace: spaceA })).toThrow()
  expect(() => other.saveLayout('unknown', defaultLayout('unknown'))).toThrow()
  expect(other.restoreLayout(spaceA, bounds).activeSpace).toBe(spaceA)
  // 저장된 배치가 깨졌으면 기본 배치로 연다
  reopened.db.prepare('UPDATE layouts SET layout=? WHERE spaceId=?').run('{"root":1}', spaceB)
  expect(other.restoreLayout(spaceB, bounds)).toEqual(defaultLayout(spaceB))
  reopened.close()
})

test('tabs are unique, panes collapse, and a missing document falls back to the overview', () => {
  let layout = defaultLayout('s')
  const [first] = panes(layout)
  expect(first.tabs).toEqual(['overview'])
  layout = openTab(layout, 'session')
  layout = openTab(layout, 'diff')
  layout = openTab(layout, 'session')
  expect(panes(layout)).toHaveLength(1)
  expect(panes(layout)[0]).toMatchObject({ tabs: ['overview', 'session', 'diff'], active: 'session' })

  layout = moveTab(layout, 'session', first.id, 'right')
  expect(layout.root).toMatchObject({ kind: 'split', direction: 'row' })
  expect(panes(layout).map((p) => p.tabs)).toEqual([['overview', 'diff'], ['session']])
  layout = moveTab(layout, 'diff', panes(layout)[1].id, 'top')
  expect(panes(layout).map((p) => p.tabs)).toEqual([['overview'], ['diff'], ['session']])
  layout = moveTab(layout, 'diff', panes(layout)[2].id, 'center')
  expect(panes(layout).map((p) => p.tabs)).toEqual([['overview'], ['session', 'diff']])
  // 하나뿐인 탭을 자기 패널의 가장자리로 옮기는 것은 아무 일도 아니다
  expect(moveTab(layout, 'overview', panes(layout)[0].id, 'left')).toEqual(layout)

  layout = closeTab(layout, 'diff')
  layout = closeTab(layout, 'session')
  expect(layout.root.kind).toBe('pane')
  expect(panes(closeTab(layout, 'overview'))[0].tabs).toEqual(['overview'])

  let docs = openTab(openTab(defaultLayout('s'), 'doc:a'), 'doc:b')
  docs = moveTab(docs, 'doc:b', panes(docs)[0].id, 'right')
  const known = { sessions: [], docs: ['a'], bounds }
  // 개요가 이미 열려 있으면 없어진 문서 탭만 사라지고, 열려 있지 않으면 그 자리가 개요가 된다
  expect(panes(normalize(docs, known)).map((p) => p.tabs)).toEqual([['overview', 'doc:a']])
  const alone = closeTab(moveTab(openTab(docs, 'session'), 'session', panes(docs)[0].id, 'center'), 'overview')
  expect(panes(alone).map((p) => p.tabs)).toEqual([['doc:a', 'session'], ['doc:b']])
  expect(panes(normalize(alone, known)).map((p) => p.tabs)).toEqual([['doc:a', 'session'], ['overview']])
  expect(panes(normalize(alone, { ...known, docs: [] })).map((p) => p.tabs)).toEqual([['overview', 'session']])
  expect(normalize(openTab(defaultLayout('s'), 'session:gone'), known)).toEqual(defaultLayout('s'))
  expect(panes(normalize(openTab(defaultLayout('s'), 'session'), known))[0].tabs).toEqual(['overview', 'session'])
})

test('split sizes stay usable when the window shrinks and maximize survives only while its pane exists', () => {
  let layout = moveTab(openTab(defaultLayout('s'), 'session'), 'session', panes(defaultLayout('s'))[0].id, 'right')
  layout = resize(layout, [], 0.95)
  const ratio = (l: typeof layout) => (l.root.kind === 'split' ? l.root.ratio : 0)
  expect(ratio(layout)).toBe(0.95)
  const known = { sessions: [], docs: [] }
  // 1200px에서는 오른쪽이 최소 폭 280px를 지키도록, 500px에서는 반반으로 보정한다
  expect(ratio(normalize(layout, { ...known, bounds }))).toBeCloseTo(1 - 280 / 1200)
  expect(ratio(normalize(layout, { ...known, bounds: { width: 500, height: 800 } }))).toBe(0.5)
  expect(ratio(resize(layout, [], -3))).toBe(0.05)
  expect(resize(layout, ['first'], 0.5)).toEqual(layout)

  const target = panes(layout)[1].id
  const maximized = { ...layout, maximized: target }
  expect(normalize(maximized, { ...known, bounds }).maximized).toBe(target)
  expect(closeTab(maximized, 'session').maximized).toBeNull()
})

test('layouts never grow past what the store accepts, so a save cannot be refused', () => {
  // 새로 생긴 패널을 계속 아래로 나누면 깊이 한도에서 멈춘다
  let chain = defaultLayout('s')
  for (let i = 0; i < 14; i++) {
    chain = openTab(chain, 'doc:d' + i, panes(chain).at(-1)!.id)
    chain = moveTab(chain, 'doc:d' + i, panes(chain).at(-1)!.id, 'bottom')
  }
  expect(parseLayout(chain, 's')).toEqual(chain)
  expect(panes(chain)).toHaveLength(9)
  // 한도에 닿은 뒤의 분할은 배치를 그대로 둔다
  const last = panes(chain).at(-1)!
  expect(moveTab(chain, last.active, last.id, 'right')).toBe(chain)

  // 한 패널의 탭도 한도까지만 열린다
  let crowded = defaultLayout('s')
  for (let i = 0; i < 40; i++) crowded = openTab(crowded, 'doc:t' + i)
  expect(panes(crowded)[0].tabs).toHaveLength(30)
  expect(parseLayout(crowded, 's')).toEqual(crowded)
})

test('opening or moving a tab outside the maximized pane ends the maximize', () => {
  const base = moveTab(openTab(defaultLayout('s'), 'diff'), 'diff', 'p1', 'right')
  const [left, right] = panes(base)
  const maximized = { ...base, maximized: left.id }
  // 최대화된 패널 안에서 여는 탭은 최대화를 유지한다
  expect(openTab(maximized, 'doc:a', left.id).maximized).toBe(left.id)
  expect(openTab(maximized, 'overview').maximized).toBe(left.id)
  // 가려진 패널에 열리거나 옮겨진 탭은 보이도록 최대화를 푼다
  expect(openTab(maximized, 'session', right.id).maximized).toBeNull()
  expect(openTab(maximized, 'diff').maximized).toBeNull()
  const wide = openTab(maximized, 'doc:a', left.id)
  expect(moveTab(wide, 'doc:a', left.id, 'bottom').maximized).toBeNull()
})
