import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { frame, type ProviderAdapter } from '../providers/adapter'
import type { Provider } from '../../shared/contracts'

export function fake(provider: Provider): ProviderAdapter {
  const abort = new AbortController()
  let pending: ((allow: boolean) => void) | undefined
  const requestId = randomUUID()
  function close() {
    abort.abort()
    pending?.(false)
    pending = undefined
  }
  return {
    async capabilities() {
      return {
        provider,
        route: 'demo',
        models: [{ value: 'Loopbox', displayName: 'Loopbox' }],
        skills: [],
        stream: true,
        cancel: true,
        resume: true,
        approval: true,
        note: '외부 전송 없는 모의 연결'
      }
    },
    async *start({ text }) {
      yield frame('delta', 'Loopbox 데모에서 요청을 확인했습니다. ')
      await delay(120, undefined, { signal: abort.signal })
      if (text.includes('추가 질문')) {
        yield frame('input', '어떤 트랙을 살펴볼까요?')
        return
      }
      yield frame('tool', '트랙 필터 예시 확인')
      const permission = new Promise<boolean>((resolve) => {
        pending = resolve
      })
      yield {
        kind: 'approval',
        payload: { requestId, text: 'Loopbox 예시 작업 목록 읽기 · 파일 변경 없음', permitted: true }
      }
      if (await permission) {
        yield frame('decision', '이번 요청을 허용했습니다.')
        for (const part of ['장르 변경 시 ', '첫 페이지로 이동하는지 확인해 보세요.']) {
          await delay(80, undefined, { signal: abort.signal })
          yield frame('delta', part)
        }
        yield frame('link', '작업 목록 보기')
      } else yield frame('decision', '거절했습니다. 도구를 실행하지 않았습니다.')
      yield frame('completed', '')
    },
    async decide(id, allow) {
      if (id !== requestId || !pending) throw new Error('approval')
      pending(allow)
      pending = undefined
    },
    async cancel() {
      close()
    },
    async resume() {},
    close
  }
}
