<script setup lang="ts">
import { ref } from 'vue'
import { act } from './chat'
import type { SessionEvent } from '../../shared/contracts'
const props = defineProps<{ event: SessionEvent; active: boolean }>()
const pending = ref(false)
async function decide(allow: boolean) {
  const { sessionId, turnId, payload } = props.event
  if (pending.value || !props.active || !payload.requestId) return
  pending.value = true
  if (!(await act({ kind: 'decide', id: sessionId, turnId, requestId: payload.requestId, allow })))
    pending.value = false
}
</script>
<template>
  <strong>권한 요청</strong>
  <div>{{ event.payload.text }}</div>
  <div v-if="active" class="row">
    <button
      v-for="allow in [false, true]"
      :key="String(allow)"
      :disabled="pending || (allow && !event.payload.permitted)"
      class="outline"
      @click="decide(allow)"
    >
      {{ allow ? '이번만 허용' : '거절' }}
    </button>
  </div>
</template>
<style scoped>
.row {
  margin-top: 10px;
}
</style>
