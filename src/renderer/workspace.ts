import { ref, shallowRef } from 'vue'
import type { Workspace, Result } from '../shared/contracts'

export const state = shallowRef<Workspace>()
export const error = ref('')
export const busy = ref(false)
export const api = window.codemoru
export async function run(request: Promise<Result>) {
  busy.value = true
  error.value = ''
  try {
    const result = await request
    if (result.ok) state.value = result.data
    else error.value = result.recovery
    return result.ok
  } catch {
    error.value = '앱과 연결할 수 없습니다. 다시 열어 주세요.'
    return false
  } finally {
    busy.value = false
  }
}
