import { computed, ref, shallowRef, watch } from 'vue'
import type { ChatAction, Conversation } from '../../shared/contracts'
import { state, error } from '../../renderer/workspace'
export const chat = shallowRef<Conversation>()
export const current = computed(() => chat.value?.sessions.find((s) => s.id === chat.value?.selected))
export const chatError = ref('')
let serial = 0
export async function act(action: ChatAction) {
  const spaceId = state.value?.spaceId
  if (!spaceId) return false
  const ticket = ++serial
  const mode = state.value!.mode
  if (action.kind !== 'list') chatError.value = ''
  try {
    const result = await window.chat.request({ ...action, mode, spaceId })
    if (state.value?.mode !== mode || state.value.spaceId !== spaceId) return false
    if (result.ok) {
      if (ticket === serial) chat.value = result.data
      else if (['resume', 'billing', 'probe', 'loginCodex'].includes(action.kind)) void act({ kind: 'list' })
    } else if (action.kind !== 'list' || ticket === serial) chatError.value = result.recovery
    return result.ok
  } catch {
    if (ticket === serial) error.value = '세션 연결을 확인하세요.'
    return false
  }
}
watch(
  () => [state.value?.mode, state.value?.spaceId],
  (now, old) => {
    if (now[0] === old?.[0] && now[1] === old?.[1]) return
    serial++
    chat.value = undefined
    chatError.value = ''
    void act({ kind: 'list' })
  },
  { immediate: true, flush: 'sync' }
)
let refresh: number | undefined
window.chat.subscribe(() => {
  if (refresh !== undefined) return
  refresh = window.setTimeout(() => {
    refresh = undefined
    void act({ kind: 'list' })
  }, 40)
})
export const labels = {
  waitingApproval: '승인 대기',
  waitingInput: '입력 대기',
  running: '응답 중',
  completed: '완료',
  failed: '실패',
  cancelled: '취소됨',
  interrupted: '중단됨'
}
