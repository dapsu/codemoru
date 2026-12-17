<script setup lang="ts">
import { ref, watch } from 'vue'
import { studio, request } from '../../renderer/studio'
import { stages, providerNames, guidanceScopes, type RunTask, type RunRecord } from '../../shared/contracts'
import { space, busy } from '../../renderer/workspace'
import { act, labels, chat } from '../sessions/chat'
import Modal from '../../renderer/Modal.vue'
const emit = defineEmits<{ session: [] }>()
const status = { ...labels, queued: '대기 중' }
const changing = ref<RunTask>()
const text = ref('')
const active = (run: RunRecord) => run.tasks.some((t) => ['queued', 'running'].includes(t.status))
let seen = chat.value?.runRevision
watch([() => chat.value?.runRevision, busy], ([revision, waiting]) => {
  if (waiting || revision === undefined || revision === seen) return
  seen = revision
  if (studio.value?.runs.some(active)) void request({ kind: 'list' })
})
function change(t: RunTask) {
  changing.value = t
  text.value = t.text
}
async function redirect() {
  if (changing.value && (await request({ kind: 'redirect', id: changing.value.id, text: text.value })))
    changing.value = undefined
}
async function open(id: string) {
  if (await act({ kind: 'select', id })) emit('session')
}
function available(id: string) {
  return chat.value?.sessions.some((s) => s.id === id)
}
</script>
<template>
  <template v-if="studio?.runs.length">
    <header>
      <h2>실행 기록</h2>
      <small>{{ studio.runs.length }}개</small>
    </header>
    <details v-for="(r, i) in studio.runs" :key="r.id" class="card" :open="i === 0">
      <summary>
        {{ stages[r.plan.stage] }} · {{ r.plan.steps[0].text.slice(0, 48) }}　{{
          r.tasks.filter((t) => t.status === 'completed').length
        }}
        / {{ r.tasks.length }}
      </summary>
      <div class="row">
        <button class="outline" :disabled="!available(r.leadId)" @click="open(r.leadId)">대표 세션</button>
        <button v-if="active(r)" @click="request({ kind: 'cancelRun', id: r.id })">실행 중단</button>
      </div>
      <details>
        <summary>실행 기준</summary>
        <p v-for="g in r.plan.guidance" :key="g.scope">
          {{ guidanceScopes[g.scope] }} · {{ g.text || '없음' }}
        </p>
        <p
          v-for="v in studio.versions.filter(
            (v) => r.plan.refs.includes(v.id) || r.plan.decisions.includes(v.id)
          )"
          :key="v.id"
        >
          {{ v.topic }} / {{ v.title }} · v{{ v.number }}
          {{ studio.versions.find((d) => d.docId === v.docId)?.id !== v.id || v.stale ? '· 갱신 필요' : '' }}
        </p>
      </details>
      <section v-for="t in r.tasks" :key="t.id">
        <div class="row">
          <strong>{{ t.step.id }}. {{ t.role.name }} · r{{ t.revision }}</strong>
          <small>{{ status[t.status] }}</small>
          <button
            v-if="t.step.mode === 'delegated'"
            :disabled="!available(t.sessionId)"
            @click="open(t.sessionId)"
          >
            개별 세션
          </button>
          <button v-if="!space?.archived && available(t.sessionId) && available(r.leadId)" @click="change(t)">
            지시 변경
          </button>
        </div>
        <details>
          <summary>
            {{ providerNames[t.step.provider] }} · {{ t.step.model || '기본 모델' }} · 지시와 결과
          </summary>
          <p>{{ stages[t.step.stage ?? r.plan.stage] }} · {{ t.role.instructions }}</p>
          <p v-if="t.step.application">
            {{ t.step.application.name }} · {{ t.step.application.source }} {{ t.step.application.version }} ·
            {{ t.step.application.method }} · {{ t.step.application.digest }}
          </p>
          <p>{{ t.evidence }}</p>
          <p>{{ t.text }}</p>
          <p>{{ t.result }}</p>
        </details>
        <details v-if="t.history.length">
          <summary>이전 기록 {{ t.history.length }}개</summary>
          <div v-for="h in t.history" :key="h.revision">
            <small>r{{ h.revision }} · {{ status[h.status] }}</small>
            <p>{{ h.text }}</p>
            <p>{{ h.evidence }} {{ h.result }}</p>
          </div>
        </details>
      </section>
    </details>
    <Modal v-if="changing" title="지시 변경" @close="changing = undefined">
      <form @submit.prevent="redirect">
        <b
          >{{ changing.role.name }} · {{ providerNames[changing.step.provider] }} ·
          {{
            changing.step.route === 'api'
              ? 'API 별도 과금'
              : changing.step.route === 'demo'
                ? '데모'
                : '구독 로그인'
          }}</b
        >
        <p v-if="changing.step.application">
          같은 스킬을 다시 적용합니다. {{ changing.step.application.source }} ·
          {{ changing.step.application.name }} · {{ changing.step.application.method }}
        </p>
        <p>{{ changing.result || status[changing.status] }}</p>
        <label>새 지시<textarea rows="5" v-model="text" required maxlength="12000" /></label>
        <small
          >같은 설정과 참조로 이 작업을 다시 실행합니다. 이전 결과와 이미 실행한 후속 작업은 이전 기록에
          남습니다.</small
        >
        <button class="primary" :disabled="busy || !text.trim()">지시 변경 후 실행</button>
      </form></Modal
    >
  </template>
  <style scoped>
    header {
      margin: 22px 0 12px;
    }
    .card {
      margin: 10px 0;
      padding: 14px;
      overflow-wrap: anywhere;
    }
    summary {
      cursor: pointer;
      font-weight: 600;
      padding: 6px 0;
    }
    details details summary {
      color: var(--muted);
      font-size: 13px;
      font-weight: 400;
    }
    section {
      border-top: 1px solid var(--line);
      padding: 8px 0;
    }
    strong {
      flex: 1;
    }
    p {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .row {
      flex-wrap: wrap;
    }
  </style>
</template>
