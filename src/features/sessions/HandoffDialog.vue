<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { Settings2, RefreshCw } from '@lucide/vue'
import { providerNames, type Session, type Route, type HandoffNotes } from '../../shared/contracts'
import { state } from '../../renderer/workspace'
import Modal from '../../renderer/Modal.vue'
import Connections from '../billing/Connections.vue'
import { act, chat, chatError } from './chat'
import { handoff, handoffTargets, otherProviders, messages } from './handoff'

const props = defineProps<{ source: Session }>()
const emit = defineEmits<{ close: [] }>()
const demo = computed(() => state.value?.mode === 'demo')
const settings = ref(false)
const loading = ref(false)
const unavailable = ref<string[]>([])
const pending = ref(false)
const destination = ref('')
const names: Record<Route, string> = { subscription: '구독 로그인', api: 'API · 별도 과금', demo: '데모' }
const alternatives = otherProviders(props.source.provider)
const options = computed(() => {
  const data = chat.value?.connections
  if (!data || !state.value) return []
  return handoffTargets(props.source.provider, state.value.mode, data)
    .filter((item) => item.route !== 'subscription' || !unavailable.value.includes(item.provider))
    .map((item) => ({
      ...item,
      id: item.provider + '-' + item.route,
      label: providerNames[item.provider] + ' · ' + names[item.route]
    }))
})
const target = computed(() => options.value.find((option) => option.id === destination.value))
const notes = ref<HandoffNotes>({ summary: '', decision: '', version: '' })
const selected = ref<string[]>([])
const choices = computed(() =>
  messages(props.source.events).filter((e) => ['user', 'delta'].includes(e.kind))
)
const refs = computed(() =>
  choices.value.filter((e) => selected.value.includes(e.eventId)).flatMap((e) => e.refs)
)
const preview = computed(() => handoff(props.source.events, refs.value, notes.value))
async function refresh() {
  settings.value = false
  destination.value = ''
  if (demo.value || loading.value) return
  loading.value = true
  const results = await Promise.all(
    alternatives.map((provider) => act({ kind: 'probe', provider, route: 'subscription' }))
  )
  unavailable.value = alternatives.filter((_, i) => !results[i])
  loading.value = false
}
onMounted(refresh)
async function transfer() {
  if (!target.value || pending.value || loading.value || preview.value.length > 64000) return
  pending.value = true
  const { provider, route } = target.value
  if (
    await act({
      kind: 'handoff',
      id: props.source.id,
      provider,
      route,
      refs: refs.value,
      notes: { ...notes.value }
    })
  )
    emit('close')
  pending.value = false
}
</script>
<template>
  <Modal title="제공사 변경" @close="!pending && emit('close')">
    <form @submit.prevent="transfer">
      <div class="row toolbar">
        <span>현재 · {{ providerNames[source.provider] }}</span>
        <template v-if="!demo">
          <button
            type="button"
            aria-label="연결 새로고침"
            title="연결 새로고침"
            :disabled="pending || loading"
            @click="refresh"
          >
            <RefreshCw />
          </button>
          <button
            type="button"
            aria-label="연결 설정 열기"
            :disabled="pending || loading"
            @click="settings = true"
          >
            <Settings2 />연결 설정
          </button>
        </template>
      </div>
      <p v-if="loading" role="status" class="empty">연결 확인 중…</p>
      <div v-else-if="!options.length" class="empty">
        <strong>변경할 수 있는 연결이 없습니다.</strong>
        <p>연결 설정에서 다른 제공사에 로그인한 뒤 다시 확인하세요.</p>
      </div>
      <fieldset v-else>
        <legend>사용할 연결</legend>
        <label
          v-for="option in options"
          :key="option.id"
          class="route"
          :class="{ chosen: destination === option.id }"
        >
          <input
            v-model="destination"
            type="radio"
            name="destination"
            :value="option.id"
            :aria-label="option.label"
            :disabled="pending"
          />
          <strong>{{ providerNames[option.provider] }}</strong>
          <span :class="{ paid: option.route === 'api' }">{{ names[option.route] }}</span>
        </label>
      </fieldset>
      <template v-if="target">
        <p>
          원래 대화는 그대로 두고 선택한 내용만 새 세션의 초안에 담습니다. 메시지는 자동으로 전송되지
          않습니다.
        </p>
        <label>요약<input v-model="notes.summary" placeholder="공유할 내용" /></label>
        <details>
          <summary>결정·버전 추가</summary>
          <label>결정<input v-model="notes.decision" placeholder="합의한 사항" /></label>
          <label>버전<input v-model="notes.version" placeholder="참조할 버전과 발췌문" /></label>
        </details>
        <div class="choices" v-if="choices.length">
          <label v-for="e in choices" :key="e.eventId"
            ><input type="checkbox" v-model="selected" :value="e.eventId" />{{ e.payload.text }}</label
          >
        </div>
        <template v-if="preview">
          <h3>초안 미리보기</h3>
          <div class="preview">{{ preview }}</div>
        </template>
        <p v-if="preview.length > 64000" class="error">64,000자 이내로 줄여 주세요.</p>
        <button class="primary" :disabled="pending || preview.length > 64000">
          {{ preview ? '새 세션에 복사' : '빈 세션 열기' }}
        </button>
      </template>
      <p class="error" role="alert" v-if="chatError">{{ chatError }}</p>
    </form>
  </Modal>
  <Connections v-if="settings" :provider="alternatives[0]" @close="refresh" />
</template>
<style scoped>
.toolbar {
  margin: 10px 0 15px;
  font-size: 13px;
  color: var(--muted);
  gap: 4px;
}
.toolbar span {
  margin-right: auto;
}
.toolbar button {
  font-size: 13px;
  padding: 6px;
  gap: 5px;
}
summary {
  cursor: pointer;
  font-size: 13px;
  margin: 12px 0;
  color: var(--purple);
}
fieldset {
  border: 0;
  margin: 0;
  padding: 0;
}
legend,
h3 {
  font-size: 14px;
  font-weight: 600;
  padding: 0;
}
.route {
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 13px;
  margin: 8px 0 0;
  cursor: pointer;
}
.route:hover,
.chosen {
  background: #f5f4ff;
  border-color: var(--purple);
}
.route span {
  margin-left: auto;
  font-size: 13px;
  color: var(--muted);
}
.route .paid {
  color: #9c5511;
}
p {
  font-size: 13px;
  line-height: 1.6;
  margin: 12px 0;
}
p:not(.error) {
  color: #55596a;
}
.empty {
  background: #f7f8fb;
  border-radius: 10px;
  padding: 22px 12px;
  text-align: center;
}
.empty p {
  margin: 6px 0 0;
}
.choices {
  max-height: 135px;
  overflow: auto;
  margin: 8px 0 16px;
}
.choices label {
  font-weight: 400;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  margin: 5px 0;
}
input[type='checkbox'],
input[type='radio'] {
  width: auto;
  margin: 0 8px 0 0;
  accent-color: var(--purple);
}
h3 {
  margin-top: 16px;
}
</style>
