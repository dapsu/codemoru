import { computed, shallowRef, watch, toRaw } from 'vue'
import type { Studio, StudioAction } from '../shared/contracts'
import { state, space, error, busy } from './workspace'
export const studio = shallowRef<Studio>()
export const documents = computed(
  () =>
    studio.value?.versions.filter(
      (v, i, items) => v.spaceId === space.value?.id && items.findIndex((x) => x.docId === v.docId) === i
    ) ?? []
)
export async function request(action: StudioAction) {
  const spaceId = state.value?.spaceId,
    mode = state.value?.mode
  if (!spaceId || !mode) return
  const transient = ['listSkills', 'propose', 'cancelProposal', 'reviseProposal', 'planProposal', 'implementation', 'review', 'preview', 'compareFrames', 'diff'].includes(
    action.kind
  )
  const writing = action.kind !== 'list' && !transient
  if (writing) {
    if (busy.value) return
    busy.value = true
    error.value = ''
  }
  try {
    const result = await window.studio.request({
      ...JSON.parse(JSON.stringify(toRaw(action))),
      spaceId,
      mode
    })
    if (state.value?.mode !== mode || state.value.spaceId !== spaceId) return
    if (result.ok && transient) return result.data
    if (!result.ok && action.kind === 'cancelProposal') return
    if (result.ok) return (studio.value = result.data)
    error.value = result.recovery
  } catch {
    error.value = '기록을 불러올 수 없습니다.'
  } finally {
    if (writing) busy.value = false
  }
}
watch(
  () => [state.value?.mode, state.value?.spaceId],
  (now, old) => {
    if (now[0] === old?.[0] && now[1] === old?.[1]) return
    studio.value = undefined
    void request({ kind: 'list' })
  },
  { immediate: true }
)
