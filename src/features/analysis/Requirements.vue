<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ExternalLink, Plus } from '@lucide/vue'
import Modal from '../../renderer/Modal.vue'
import { busy, space } from '../../renderer/workspace'
import { request, studio } from '../../renderer/studio'
import {
  findingKinds,
  sourceAreas,
  sourceStatuses,
  type AnalysisDraft,
  type AnalysisQuestion,
  type Source,
  type SourceInput
} from '../../shared/contracts'
const view = computed(() => studio.value?.analysis)
const archived = computed(() => !!space.value?.archived)
const blank = (): SourceInput => ({
  area: 'service',
  url: '',
  summary: '',
  status: 'adopted',
  reason: '',
  opened: false
})
const editing = ref<{ id?: string; input: SourceInput }>()
const draft = ref<AnalysisDraft>({ scope: '', outOfScope: '', acceptance: '' })
const decisions = ref<string[]>([])
const question = ref('')
const answering = ref<AnalysisQuestion>()
const reply = ref('')
const kinds = computed(() => {
  const f = view.value?.findings
  const map = new Map<string, keyof typeof findingKinds>()
  if (f) for (const k of ['verified', 'assumptions', 'missing', 'excluded'] as const)
    for (const s of f[k]) map.set(s.id, s.kind)
  return map
})
const decisionOptions = computed(() => studio.value?.versions.filter((v) => v.kind === 'decision') ?? [])
let loaded: string | undefined
watch(
  view,
  (v) => {
    const key = space.value?.id
    if (!v || loaded === key) return
    loaded = key
    draft.value = { ...v.draft }
    decisions.value = [...v.findings.decisions]
  },
  { immediate: true }
)
const web = (url: string) => /^https?:\/\//.test(url)
function edit(s?: Source) {
  editing.value = s
    ? {
        id: s.id,
        input: {
          area: s.area,
          url: s.url,
          summary: s.summary,
          status: s.status,
          reason: s.reason,
          opened: !!s.checkedAt
        }
      }
    : { input: blank() }
}
async function saveSource() {
  if (!editing.value) return
  const { id, input } = editing.value
  if (await request({ kind: 'saveSource', input: { ...input, opened: input.opened && !!input.url.trim() && input.status !== 'failed' }, id }))
    editing.value = undefined
}
async function ask() {
  if (await request({ kind: 'addQuestion', text: question.value })) question.value = ''
}
async function answer() {
  if (!answering.value) return
  const result = await request({ kind: 'answerQuestion', id: answering.value.id, text: reply.value })
  if (result?.saved && !decisions.value.includes(result.saved)) {
    const prior = answering.value.decisionId
    decisions.value = [...decisions.value.filter((d) => d !== prior), result.saved]
  }
  if (result) answering.value = undefined
}
function startAnswer(q: AnalysisQuestion) {
  answering.value = q
  reply.value = ''
}
async function save() {
  const known = new Set(decisionOptions.value.map((v) => v.id))
  await request({
    kind: 'saveAnalysis',
    draft: draft.value,
    decisions: decisions.value.filter((d) => known.has(d))
  })
}
</script>
<template>
  <section v-if="view" class="analysis-view">
    <header>
      <h2>레퍼런스</h2>
      <small>{{ view.findings.verified.length }}개 확인 · {{ view.findings.missing.length }}개 누락</small>
      <button v-if="!archived" @click="edit()"><Plus />자료 추가</button>
    </header>
    <section class="card">
      <div v-for="s in view.sources" :key="s.id" class="source">
        <div class="row">
          <span class="tag">{{ sourceAreas[s.area] }}</span>
          <strong>{{ s.url || '출처 없음' }}</strong>
          <span class="tag" :data-kind="kinds.get(s.id)">{{ findingKinds[kinds.get(s.id) ?? 'missing'] }}</span>
        </div>
        <p>{{ s.summary }}</p>
        <small
          >{{ sourceStatuses[s.status] }}{{ s.reason ? ' · ' + s.reason : '' }}{{
            s.checkedAt ? ' · 확인일 ' + s.checkedAt : s.url && s.status === 'adopted' ? ' · 직접 확인 전' : ''
          }}</small
        >
        <div class="row">
          <button v-if="web(s.url)" @click="request({ kind: 'openSource', id: s.id })">
            <ExternalLink />브라우저로 열기
          </button>
          <button v-if="!archived" @click="edit(s)">수정</button>
        </div>
      </div>
      <p v-if="!view.sources.length" class="empty">
        서비스 사례, 기술 근거, 코드 위치를 기록하세요. 직접 열어 본 자료만 확인함으로 표시됩니다.
      </p>
    </section>

    <header>
      <h2>미결정 질문</h2>
      <small>{{ view.questions.filter((q) => !q.decisionId).length }}개</small>
    </header>
    <section class="card">
      <div v-for="q in view.questions" :key="q.id" class="row source">
        <strong>{{ q.text }}</strong>
        <small>{{ q.decisionId ? '결정으로 저장됨' : '답변 대기' }}</small>
        <button v-if="!archived" @click="startAnswer(q)">{{ q.decisionId ? '답변 수정' : '답변' }}</button>
      </div>
      <form v-if="!archived" class="row source" @submit.prevent="ask">
        <input v-model="question" aria-label="새 질문" maxlength="500" placeholder="확인할 질문" />
        <button class="outline" :disabled="busy || !question.trim()">질문 추가</button>
      </form>
    </section>

    <header>
      <h2>요구사항 분석서</h2>
      <small>{{ view.docId ? '산출물에 버전으로 저장됩니다' : '아직 저장하지 않음' }}</small>
    </header>
    <form class="card draft" @submit.prevent="save">
      <label>범위<textarea v-model="draft.scope" rows="3" maxlength="20000" :readonly="archived" /></label>
      <label
        >제외 범위<textarea v-model="draft.outOfScope" rows="2" maxlength="20000" :readonly="archived"
      /></label>
      <label
        >인수 조건<textarea v-model="draft.acceptance" rows="3" maxlength="20000" :readonly="archived"
      /></label>
      <details v-if="decisionOptions.length" open>
        <summary>반영할 결정 · {{ decisions.length }}</summary>
        <label v-for="v in decisionOptions" :key="v.id" class="check"
          ><input v-model="decisions" type="checkbox" :value="v.id" :disabled="archived" />{{ v.topic }} /
          {{ v.title }} · v{{ v.number }}</label
        >
      </details>
      <small
        >확인한 자료, 출처 없는 추정, 누락 항목, 답변하지 않은 질문을 구분해 문서에 넣습니다. 누락이 있어도
        저장할 수 있습니다.</small
      >
      <button v-if="!archived" class="primary" :disabled="busy">분석서 저장</button>
    </form>

    <Modal v-if="editing" :title="editing.id ? '자료 수정' : '자료 추가'" @close="editing = undefined">
      <form @submit.prevent="saveSource">
        <label
          >분류<select v-model="editing.input.area">
            <option v-for="(name, k) in sourceAreas" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
        <label
          >URL 또는 파일 위치<input
            v-model="editing.input.url"
            maxlength="2000"
            placeholder="비워 두면 출처 없는 추정으로 기록합니다"
        /></label>
        <label>요약<textarea v-model="editing.input.summary" rows="3" maxlength="4000" required /></label>
        <label
          >판정<select v-model="editing.input.status">
            <option v-for="(name, k) in sourceStatuses" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
        <label
          >{{ editing.input.status === 'excluded' ? '제외 이유' : editing.input.status === 'failed' ? '실패 사유' : '채택 이유'
          }}<input v-model="editing.input.reason" maxlength="2000" :required="editing.input.status !== 'failed'"
        /></label>
        <label class="check"
          ><input
            v-model="editing.input.opened"
            type="checkbox"
            :disabled="!editing.input.url.trim() || editing.input.status === 'failed'"
          />이 자료를 직접 열어 내용을 확인했습니다</label
        >
        <small>앱은 자료를 대신 열거나 내려받지 않습니다. 확인일은 처음 확인 표시한 날로 기록됩니다.</small>
        <button class="primary" :disabled="busy || !editing.input.summary.trim()">저장</button>
      </form>
    </Modal>
    <Modal v-if="answering" title="질문에 답변" @close="answering = undefined">
      <form @submit.prevent="answer">
        <b>{{ answering.text }}</b>
        <label>답변<textarea v-model="reply" rows="4" maxlength="12000" required /></label>
        <small>답변은 사용자 결정 문서로 저장되고 분석서에 반영할 결정으로 선택됩니다.</small>
        <button class="primary" :disabled="busy || !reply.trim()">결정으로 저장</button>
      </form>
    </Modal>
  </section>
</template>
<style scoped>
header {
  margin: 22px 0 12px;
}
.source {
  padding: 12px 14px;
  overflow-wrap: anywhere;
}
.source + .source {
  border-top: 1px solid var(--line);
}
.source strong {
  flex: 1;
}
.source p {
  margin: 6px 0;
  white-space: pre-wrap;
}
.source input {
  flex: 1;
}
.draft {
  padding: 14px;
  display: grid;
  gap: 10px;
}
.draft textarea {
  width: 100%;
}
.check {
  display: flex;
  gap: 6px;
  align-items: center;
}
.check input {
  width: auto;
}
.tag[data-kind='verified'] {
  color: #1a8a63;
}
.tag[data-kind='missing'] {
  color: #c0453a;
}
</style>
