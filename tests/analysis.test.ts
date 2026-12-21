import { expect, test } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { analysis, buildAnalysis } from '../src/features/analysis/collect'
import { versions } from '../src/features/artifacts/versions'
import type { Source, SourceInput } from '../src/shared/contracts'
import { tempDir } from './temp'

const input: SourceInput = {
  area: 'service',
  url: 'https://loopbox.example/filters',
  summary: '장르 필터는 목록 상단에 둔다.',
  status: 'adopted',
  reason: 'Loopbox 목록 구조와 같다.',
  opened: true
}

test('distinguishUnverified', () => {
  const source: Source = { ...input, id: 'a', spaceId: 'filter', checkedAt: '2026-12-17' }
  const result = buildAnalysis(
    [
      source,
      { ...source, id: 'b', url: '' },
      { ...source, id: 'c', status: 'failed', checkedAt: null },
      // 모델이 답변에 적은 주소처럼 사용자가 직접 열지 않은 자료
      { ...source, id: 'd', checkedAt: null },
      { ...source, id: 'e', status: 'excluded' }
    ],
    ['decision']
  )
  const verified = result.verified
  const unsourced = result.assumptions[0]
  expect(verified[0].url).toBe(source.url)
  expect(unsourced.kind).toBe('assumption')
  expect(verified.map((s) => s.id)).toEqual(['a'])
  expect(result.missing.map((s) => s.id)).toEqual(['c', 'd'])
  expect(result.excluded.map((s) => s.id)).toEqual(['e'])
  expect(result.decisions).toEqual(['decision'])
})

test('a failed source does not block the document and answers become decisions', () => {
  const root = tempDir()
  const store = openStore('demo', root)
  const a = analysis(store, 'filter', () => new Date('2026-12-17T03:00:00Z'))
  const id = a.saveSource(input)
  a.saveSource({ ...input, url: 'https://loopbox.example/missing', status: 'failed', opened: false })
  a.saveSource({ ...input, area: 'technical', url: '', opened: false })
  const cited = a.saveSource({ ...input, area: 'code', url: 'src/tracks/filter.ts', opened: false })
  expect(a.view().sources.find((s) => s.id === id)?.checkedAt).toBe('2026-12-17')
  expect(a.view().findings.verified).toHaveLength(1)
  expect(a.view().findings.missing.map((s) => s.id)).toContain(cited)

  expect(() => a.saveSource({ ...input, status: 'failed' })).toThrow()
  expect(() => a.saveSource({ ...input, url: '', opened: true })).toThrow()
  expect(() => a.saveSource({ ...input, status: 'excluded', reason: ' ' })).toThrow()
  expect(() => analysis(store, 'stats').saveSource(input, id)).toThrow()
  expect(analysis(store, 'stats').view().sources).toEqual([])
  expect(a.link(id)).toBe(input.url)
  expect(() => a.link(cited)).toThrow()

  const question = a.addQuestion('기본 선택은 전체인가요?')
  const decision = a.answer(question, '전체를 기본으로 둔다.')
  const docs = versions(store)
  expect(docs.get(decision)).toMatchObject({ kind: 'decision', spaceId: 'filter' })
  expect(a.view().questions[0].decisionId).toBe(decision)

  const draft = { scope: '장르별 필터', outOfScope: '검색어 필터', acceptance: '장르 변경 시 첫 페이지' }
  const first = docs.get(a.save(draft, [decision]))
  expect(first).toMatchObject({ number: 1, kind: 'proposal', refs: [decision] })
  expect(first.body).toContain(input.url + ' · 확인일 2026-12-17')
  expect(first.body).toContain('https://loopbox.example/missing · 열지 못함')
  expect(first.body).toContain('src/tracks/filter.ts · 직접 확인하지 않음')
  expect(first.body.split('## 확인한 자료')[1].split('##')[0]).not.toContain('src/tracks/filter.ts')
  expect(() => a.save(draft, [first.id])).toThrow()

  // 주소를 바꾸면 다시 확인하기 전까지 확인한 자료가 아니다
  a.saveSource({ ...input, url: 'https://loopbox.example/other', opened: false }, id)
  expect(docs.get(a.save(draft, [decision])).number).toBe(2)
  expect(docs.latest(first.docId).body).not.toContain('확인일')
  store.close()

  const reopened = analysis(openStore('demo', root), 'filter').view()
  expect(reopened.docId).toBe(first.docId)
  expect(reopened.draft).toEqual(draft)
  expect(reopened.sources).toHaveLength(4)
  expect(reopened.findings.decisions).toEqual([decision])
})
