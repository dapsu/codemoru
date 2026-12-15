<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { Settings2, ArrowUp, Square, MessagesSquare } from '@lucide/vue'
import { act, chat, current, chatError, labels } from './chat'
import { messages } from './handoff'
import { state, space } from '../../renderer/workspace'
import type { ModelOption, Route } from '../../shared/contracts'
import Editor from '../artifacts/Editor.vue'
import { studio, request } from '../../renderer/studio'
import Modal from '../../renderer/Modal.vue'
import Connections from '../billing/Connections.vue'
import SessionList from './SessionList.vue'
import ApprovalCard from './ApprovalCard.vue'

const emit = defineEmits<{ overview: [] }>()
const response = ref('')
function reference(event: Event) {
  const select = event.target as HTMLSelectElement
  const v = studio.value?.versions.find((v) => v.id === select.value)
  select.value = ''
  if (!v) return
  draft.value += '\n[' + v.topic + ' / ' + v.title + ' v' + v.number + ']\n' + v.body + '\n'
  save()
}
const settings = ref(false)
const confirming = ref(false)
const sending = ref(false)
const route = ref<Route>('subscription')
const draft = ref('')
const model = ref('')
const history = ref<HTMLElement>()
const demo = computed(() => state.value?.mode === 'demo')
const running = computed(() => ['waitingApproval', 'running'].includes(current.value?.status ?? ''))
const managed = computed(() =>
  studio.value?.runs.find(
    (r) =>
      r.tasks.some((t) => t.status === 'running' || t.status === 'queued') &&
      (r.leadId === current.value?.id || r.tasks.some((t) => t.sessionId === current.value?.id))
  )
)
const timeline = computed(() => messages(current.value?.events ?? []))
const info = computed(() => current.value && chat.value?.connections?.[current.value.provider])
const paid = computed(() => !demo.value && route.value === 'api')
const blocked = computed(() => paid.value && !info.value?.enabled)
const models = computed(() => {
  let options: ModelOption[] = info.value?.models ?? []
  if (demo.value) options = [{ value: 'Loopbox', displayName: 'Loopbox' }]
  else if (paid.value && current.value?.provider === 'claude') {
    options = ['sonnet', 'opus', 'haiku'].map((value) => ({ value, displayName: value + ' (API 별칭)' }))
  }
  if (!model.value || options.some((m) => m.value === model.value)) return options
  return [...options, { value: model.value, displayName: model.value + ' (저장됨)' }]
})
const modelName = computed(
  () => models.value.find((m) => m.value === model.value)?.displayName ?? '기본 모델'
)
const provider = computed(() => (current.value?.provider === 'codex' ? 'Codex' : 'Claude'))
watch(
  () => current.value?.id,
  () => {
    draft.value = current.value?.draft ?? ''
    model.value = current.value?.model ?? ''
    route.value = current.value?.route ?? 'subscription'
    confirming.value = false
    const session = current.value
    if (session && !demo.value && !paid.value && !space.value?.archived && !info.value?.checked) {
      void act({ kind: 'probe', provider: session.provider, route: 'subscription' })
    }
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
function submit() {
  if (paid.value && !current.value?.events.length) {
    if (!blocked.value && draft.value.trim() && !space.value?.archived) confirming.value = true
    return
  }
  void send()
}
async function send() {
  const s = current.value
  if (!s || sending.value || running.value || !draft.value.trim() || blocked.value || space.value?.archived)
    return
  sending.value = true
  const ok = await act({
    kind: 'send',
    id: s.id,
    text: draft.value,
    model: model.value,
    route: demo.value ? 'demo' : route.value
  })
  if (ok && current.value?.id === s.id) {
    draft.value = ''
    confirming.value = false
  }
  sending.value = false
}
function key(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.isComposing && !event.shiftKey) {
    event.preventDefault()
    submit()
  }
}
</script>
<template>
  <section class="chat">
    <header>
      <MessagesSquare color="#6155de" />
      <h2>AI 세션</h2>
      <small>{{ demo ? '데모' : '실사용' }}</small
      ><button v-if="!demo" title="연결 설정" @click="settings = true"><Settings2 /></button>
    </header>
    <Connections v-if="settings" :provider="current?.provider ?? 'codex'" @close="settings = false" />
    <SessionList :busy="running || sending || !!managed" />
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
            >{{ event.payload.text
            }}<button
              v-if="event.kind === 'delta' && !space?.archived"
              @click="response = event.payload.text ?? ''"
            >
              산출물로 저장
            </button></template
          >
        </div>
      </div>
      <div v-if="managed" class="composer">
        <small>실행 기록에서 개별 지시를 변경할 수 있습니다.</small
        ><button @click="request({ kind: 'cancelRun', id: managed.id })">실행 중단</button>
      </div>
      <template v-else-if="current.status === 'interrupted'">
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
        <div v-if="!demo" class="row connection" :class="{ paid }">
          <select
            v-if="!current.route && (info?.enabled || paid)"
            v-model="route"
            aria-label="연결 경로"
            :disabled="sending || !!space?.archived"
          >
            <option value="subscription">구독 로그인</option>
            <option value="api" :disabled="!info?.enabled">API · 별도 과금</option>
          </select>
          <small v-else>{{ paid ? 'API · 별도 과금' : '구독 로그인' }}</small>
          <button v-if="blocked" @click="settings = true">API 켜기</button>
          <small v-else-if="paid">사용량에 따라 과금</small>
          <button
            v-else-if="info?.checked && !info.models.length"
            :title="info.note"
            @click="settings = true"
          >
            모델 목록 확인
          </button>
          <small v-else-if="!info?.checked && !space?.archived">모델 불러오는 중…</small>
        </div>
        <Editor v-if="response" :response="response" @close="response = ''" />
        <select
          v-if="studio?.versions.length"
          aria-label="산출물 참조"
          :disabled="!!space?.archived || sending"
          @change="reference"
        >
          <option value="">산출물 본문을 초안에 추가</option>
          <option
            v-for="v in studio.versions"
            :key="v.id"
            :value="v.id"
            :disabled="draft.length + v.title.length + v.topic.length + v.body.length + 24 > 64000"
          >
            {{ v.topic }} / {{ v.title }} · v{{ v.number }}
          </option>
        </select>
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
            :disabled="sending || blocked || !draft.trim() || !!space?.archived"
            @click="submit"
          >
            <ArrowUp />
          </button>
        </div>
      </div>
      <Modal v-if="confirming && paid" title="유료 API 사용 확인" @close="confirming = false">
        <form @submit.prevent="send">
          <strong>{{ provider }} · {{ modelName }}</strong>
          <p>
            이 세션은 이후 메시지도 유료 API로 바로 전송합니다. 구독료와 별개로 사용량에 따라 비용이
            청구됩니다.
          </p>
          <div class="preview">{{ draft }}</div>
          <p class="error" v-if="chatError">{{ chatError }}</p>
          <button class="primary" :disabled="sending || blocked">유료 API로 보내기</button>
        </form>
      </Modal>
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
.connection {
  margin-bottom: 8px;
  font-size: 12px;
}
.connection.paid small,
.connection.paid select {
  color: #9c5511;
}
.connection button {
  color: var(--purple);
  padding: 0;
}
.connection select {
  padding: 2px;
  max-width: 52%;
}
.composer small {
  white-space: nowrap;
}
form p {
  margin: 8px 0;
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
