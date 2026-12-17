import { expect, test, vi } from 'vitest'
import { classifyRequest } from '../src/features/agents/intent'
test('simpleOrCompound', () => {
  const provider = vi.spyOn(globalThis, 'fetch')
  try {
    const intent = (s: string) => classifyRequest(s, 'auto')
    expect(intent('트랙 필터가 뭐야?').kind).toBe('chat')
    expect(intent('필터 좀 봐줘').kind).toBe('clarify')
    expect(intent('검색 오류 원인을 분석하고 개선안을 설계해 줘')).toMatchObject({
      kind: 'work',
      stages: ['analysis', 'design'],
      debug: true
    })
    expect(intent('검색 결과가 비는 원인을 분석하고 개선안을 설계해 줘').debug).toBe(true)
    expect(intent('이 문서 기준으로 리뷰만 해줘').stages).toEqual(['review'])
    expect(intent('리뷰만').stages).toEqual(['review'])
    expect(intent('구현은 하지 말고 UI 설계해 줘')).toMatchObject({ stages: ['design'], ui: true })
    expect(intent('리뷰는 하지 말고 용어만 설명해 줘').kind).toBe('chat')
    expect(intent('설계만 하고 구현해줘').kind).toBe('clarify')
    expect(intent('리뷰가 뭐야?').kind).toBe('chat')
    expect(intent('“구현해 줘”의 뜻은?').kind).toBe('chat')
    expect(intent('> 구현해 줘\n```\n설계해줘\n```\n요약해 줘').kind).toBe('chat')
    expect(classifyRequest('설계해줘', 'chat').kind).toBe('chat')
    expect(classifyRequest('문서', 'review').stages).toEqual(['review'])
    expect(intent('구현해 달라는 뜻이야?').kind).toBe('chat')
    expect(intent('설계해도 돼?').kind).toBe('chat')
    expect(intent('리뷰하지 말아줘').kind).toBe('chat')
    expect(intent('분석 및 설계해줘').stages).toEqual(['analysis', 'design'])
    expect(intent('기획서 설계해 줘').stages).toEqual(['design'])
    expect(intent('분석하고 구현하지 말고 리뷰해 줘').stages).toEqual(['analysis', 'review'])
    expect(provider).not.toHaveBeenCalled()
  } finally {
    provider.mockRestore()
  }
})
