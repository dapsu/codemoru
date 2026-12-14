<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { ArrowUp, Square, MessagesSquare } from '@lucide/vue'
import { act, chat, current, chatError, labels } from './chat'
import { messages } from './handoff'
import { state, space } from '../../renderer/workspace'
import type { ModelOption } from '../../shared/contracts'
import SessionList from './SessionList.vue'
import ApprovalCard from './ApprovalCard.vue'

const emit = defineEmits<{ overview: [] }>()
const sending = ref(false)
const draft = ref('')
const model = ref('')
const history = ref<HTMLElement>()
const demo = computed(() => state.value?.mode === 'demo')
const running = computed(() => ['waitingApproval', 'running'].includes(current.value?.status ?? ''))
const timeline = computed(() => messages(current.value?.events ?? []))
const models: ModelOption[] = [{ value: 'Loopbox', displayName: 'Loopbox' }]
const provider = computed(() => (current.value?.provider === 'codex' ? 'Codex' : 'Claude'))
watch(
  () => current.value?.id,
  () => {
    draft.value = current.value?.draft ?? ''
    model.value = current.value?.model ?? ''
  },
  { immediate: true }
)
watch(
  [() => current.value?.id, () => current.value?.events.length],
  async () => {
    await nextTick()
    if (history.value) history.value.scrollTop = history.value.scrollHeight
  },
  { immediate: true }
)
function save() {
  if (current.value) void act({ kind: 'draft', id: current.value.id, text: draft.value, model: model.value })
}
async function send() {
  const s = current.value
  if (!s || sending.value || running.value || !draft.value.trim() || space.value?.archived)
    return
  sending.value = true
  const ok = await act({
    kind: 'send',
    id: s.id,
    text: draft.value,
    model: model.value,
    route: 'demo'
  })
  if (ok && current.value?.id === s.id) {
    draft.value = ''
  }
  sending.value = false
}
function key(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.isComposing && !event.shiftKey) {
    event.preventDefault()
    void send()
  }
}
</script>
<template>
  <section class="chat">
    <header>
      <MessagesSquare color="#6155de" />
      <h2>AI 세션</h2>
      <small>데모</small>
    </header>
    <SessionList :busy="running || sending" />
    <template v-if="current">
      <div ref="history" class="messages">
        <p v-if="!timeline.length" class="hint">
          {{
            demo
              ? 'Loopbox 모의 대화입니다. 외부로 전송하지 않습니다.'
              : '입력한 메시지만 전송합니다. 파일 수정과 명령 실행은 차단됩니다.'
          }}
        </p>
        <div v-for="event in timeline" :key="event.eventId" :class="event.kind">
          <details v-if="event.kind === 'tool'">
            <summary>도구 실행 내역</summary>
            {{ event.payload.text }}
          </details>
          <button v-else-if="event.kind === 'link'" class="outline" @click="emit('overview')">
            {{ event.payload.text }}
          </button>
          <ApprovalCard
            v-else-if="event.kind === 'approval'"
            :event="event"
            :active="
              current.status === 'waitingApproval' &&
              current.turnId === event.turnId &&
              event === timeline.findLast((e) => e.kind === 'approval')
            "
          />
          <template v-else
            ><strong v-if="event.kind === 'delta'">{{ provider }}</strong
            >{{ event.payload.text }}</template
          >
        </div>
      </div>
      <template v-if="current.status === 'interrupted'">
        <small
          >이전 요청을 자동으로 다시 보내지 않습니다. 재연결이 안 되면 새 세션을 열어 주세요.
          {{ current.route === 'api' ? '별도 과금 API 세션입니다.' : '' }}</small
        >
        <button
          class="outline"
          :disabled="!!space?.archived"
          @click="act({ kind: 'resume', id: current.id })"
        >
          상태 확인 후 재연결
        </button>
      </template>
      <div v-else class="composer">
        <textarea
          v-model="draft"
          aria-label="메시지"
          rows="3"
          maxlength="64000"
          placeholder="메시지를 입력하세요…"
          :disabled="!!space?.archived || sending"
          @input="save"
          @keydown="key"
        />
        <div class="row">
          <select
            v-model="model"
            :disabled="!!space?.archived || sending || running"
            aria-label="모델 선택"
            @change="save"
          >
            <option value="">기본 모델</option>
            <option v-for="m in models" :value="m.value" :key="m.value">{{ m.displayName }}</option>
          </select>
          <small>{{ labels[current.status] }}</small>
          <button
            v-if="running"
            class="outline"
            @click="act({ kind: 'cancel', id: current.id, turnId: current.turnId! })"
          >
            <Square />중단
          </button>
          <button
            v-else
            class="primary"
            aria-label="보내기"
            :disabled="sending || !draft.trim() || !!space?.archived"
            @click="send"
          >
            <ArrowUp />
          </button>
        </div>
      </div>
    </template>
    <p v-else class="hint">새 세션을 열어 이 스페이스에서 대화를 시작하세요.</p>
    <p v-if="chatError" class="error" role="alert">{{ chatError }}</p>
  </section>
</template>
<style scoped>
.chat {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
  padding: 18px 16px 16px;
  overflow: auto;
}
.chat :deep(button) {
  white-space: nowrap;
}
.chat select {
  min-width: 0;
}
.messages {
  overflow: auto;
  min-height: 96px;
  flex: 1;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.messages > div {
  margin: 8px 0 16px;
  white-space: pre-wrap;
}
.messages strong {
  display: block;
  margin-bottom: 6px;
  color: #5044c4;
}
.messages .user {
  width: fit-content;
  max-width: 92%;
  padding: 10px 14px;
  margin-left: auto;
  border-radius: 14px 14px 3px 14px;
  background: #eeedfc;
}
.tool,
.decision,
.cancelled,
.hint {
  font-size: 13px;
  color: #676c82;
}
.hint {
  margin: 18px 0;
}
.approval,
.composer {
  padding: 12px;
  border-radius: 12px;
  border: 1px solid #dedbf6;
  background: white;
}
.composer select {
  max-width: 46%;
  padding: 5px;
  font-size: 12px;
}
.composer small {
  white-space: nowrap;
}
.failed {
  color: #ae4141;
}
.composer {
  box-shadow: 0 3px 12px #32225f0a;
}
.composer:focus-within {
  border-color: #948bec;
}
textarea {
  resize: none;
  outline: none;
  font: inherit;
  width: 100%;
  border: none;
}
.composer .row {
  justify-content: space-between;
}
</style>
