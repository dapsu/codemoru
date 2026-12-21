<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Plus } from '@lucide/vue'
import Modal from '../../renderer/Modal.vue'
import { api, busy, run, space } from '../../renderer/workspace'
import { request, studio } from '../../renderer/studio'
import {
  artifactKinds,
  evidenceKinds,
  evidenceStates,
  type ChangeInput,
  type DesignChange,
  type DesignDraft,
  type Evidence,
  type EvidenceInput
} from '../../shared/contracts'
const view = computed(() => studio.value?.design)
const archived = computed(() => !!space.value?.archived)
const evidence = ref<{ id?: string; input: EvidenceInput }>()
const change = ref<{ id?: string; input: ChangeInput }>()
const draft = ref<DesignDraft>({ summary: '', ui: false })
const refs = ref<string[]>([])
// 문서마다 최신 버전만 입력으로 고른다. 이 설계서 자신은 제외한다.
const inputs = computed(
  () =>
    studio.value?.versions.filter(
      (v, i, items) => v.docId !== view.value?.docId && items.findIndex((x) => x.docId === v.docId) === i
    ) ?? []
)
let loaded: string | undefined
watch(
  view,
  (v) => {
    const key = space.value?.id
    if (!v || loaded === key) return
    loaded = key
    draft.value = { ...v.draft }
    refs.value = [...v.result.inputs]
  },
  { immediate: true }
)
function editEvidence(e?: Evidence) {
  evidence.value = e
    ? { id: e.id, input: { kind: e.kind, location: e.location, note: e.note } }
    : { input: { kind: 'similar', location: '', note: '' } }
}
function editChange(c?: DesignChange) {
  change.value = c
    ? {
        id: c.id,
        input: { path: c.path, summary: c.summary, reuse: [...c.reuse], alternative: c.alternative, cost: c.cost }
      }
    : { input: { path: '', summary: '', reuse: [], alternative: '', cost: '' } }
}
async function saveEvidence() {
  if (evidence.value && (await request({ kind: 'saveEvidence', ...evidence.value }))) evidence.value = undefined
}
async function saveChange() {
  if (change.value && (await request({ kind: 'saveChange', ...change.value }))) change.value = undefined
}
async function save() {
  const known = new Set(inputs.value.map((v) => v.id))
  const ok = await request({
    kind: 'saveDesign',
    draft: draft.value,
    refs: refs.value.filter((id) => known.has(id))
  })
  // 시안 요청이 작업 목록에 생겼을 수 있다
  if (ok) await run(api.workspace({}))
}
const basis = (c: DesignChange) => view.value?.evidence.filter((e) => c.reuse.includes(e.id)) ?? []
</script>
<template>
  <section v-if="view">
    <header>
      <h2>설계 근거</h2>
      <small
        >{{ view.result.verified.length }}개 확인 · {{ view.result.unverified.length }}개 미확인</small
      >
      <button v-if="!archived" @click="editEvidence()"><Plus />근거 추가</button>
    </header>
    <section class="card">
      <div v-for="e in view.evidence" :key="e.id" class="item">
        <div class="row">
          <span class="tag">{{ evidenceKinds[e.kind] }}</span>
          <strong>{{ e.location }}</strong>
          <span class="tag" :data-state="e.state">{{ evidenceStates[e.state] }}</span>
          <button v-if="!archived" @click="editEvidence(e)">수정</button>
        </div>
        <p>{{ e.note }}</p>
      </div>
      <p v-if="!view.evidence.length" class="empty">
        지침, 유사 구현, 공용 유틸과 호출부의 위치를 기록하세요. 연결된 워크트리에 파일이 있을 때만
        확인함으로 표시됩니다.
      </p>
    </section>

    <header>
      <h2>변경 파일</h2>
      <small>{{ view.changes.length }}개</small>
      <button v-if="!archived" @click="editChange()"><Plus />변경 추가</button>
    </header>
    <section class="card">
      <div v-for="c in view.changes" :key="c.id" class="item">
        <div class="row">
          <strong>{{ c.path }}</strong>
          <button v-if="!archived" @click="editChange(c)">수정</button>
        </div>
        <p>{{ c.summary }}</p>
        <small
          >재사용 근거:
          {{
            basis(c).length
              ? basis(c)
                  .map((e) => e.location + ' (' + evidenceStates[e.state] + ')')
                  .join(', ')
              : '없음 · 새로 작성'
          }}</small
        >
        <small>대안: {{ c.alternative }} · 비용: {{ c.cost }}</small>
      </div>
      <p v-if="!view.changes.length" class="empty">
        변경할 파일마다 재사용 근거와 검토한 대안의 비용을 연결하세요.
      </p>
    </section>

    <header>
      <h2>기능 설계서</h2>
      <small>{{ view.docId ? '산출물에 버전으로 저장됩니다' : '아직 저장하지 않음' }}</small>
    </header>
    <form class="card draft" @submit.prevent="save">
      <label
        >설계 개요<textarea v-model="draft.summary" rows="4" maxlength="20000" :readonly="archived"
      /></label>
      <details v-if="inputs.length" open>
        <summary>입력 문서 · {{ refs.length }}</summary>
        <label v-for="v in inputs" :key="v.id" class="check"
          ><input v-model="refs" type="checkbox" :value="v.id" :disabled="archived" />{{ v.topic }} /
          {{ v.title }} · v{{ v.number }} · {{ artifactKinds[v.kind] }}</label
        >
      </details>
      <label class="check"
        ><input v-model="draft.ui" type="checkbox" :disabled="archived" />화면이 바뀌는 변경입니다</label
      >
      <small>{{
        view.previewTaskId
          ? '시안 요청이 설계 작업으로 등록돼 있습니다.'
          : '화면 변경을 표시하고 저장하면 시안 요청을 설계 작업으로 한 번 등록합니다. 시안 자체는 만들지 않습니다.'
      }}</small>
      <small
        >분석서 없이 직접 쓴 개요나 가져온 문서만으로 저장할 수 있습니다. 저장과 승인은 구현이나 Git 명령을
        실행하지 않습니다.</small
      >
      <button v-if="!archived" class="primary" :disabled="busy || (!draft.summary.trim() && !refs.length)">
        설계서 저장
      </button>
    </form>

    <Modal v-if="evidence" :title="evidence.id ? '근거 수정' : '근거 추가'" @close="evidence = undefined">
      <form @submit.prevent="saveEvidence">
        <label
          >근거 종류<select v-model="evidence.input.kind">
            <option v-for="(name, k) in evidenceKinds" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
        <label
          >{{ evidence.input.kind === 'history' ? '커밋 또는 이슈' : '파일 위치'
          }}<input
            v-model="evidence.input.location"
            maxlength="1000"
            required
            :placeholder="evidence.input.kind === 'history' ? '예: 3f2a91c' : '예: src/tracks/filter.ts:12'"
        /></label>
        <label
          >이 근거가 보여 주는 것<textarea v-model="evidence.input.note" rows="3" maxlength="4000" required
        /></label>
        <small>{{
          evidence.input.kind === 'history'
            ? '앱은 Git 이력을 조회하지 않습니다. 관련 이력은 미확인으로 남습니다.'
            : '워크트리 기준 상대 경로를 쓰세요. 파일과 줄이 실제로 있으면 확인함이 됩니다.'
        }}</small>
        <button class="primary" :disabled="busy || !evidence.input.location.trim() || !evidence.input.note.trim()">
          근거 저장
        </button>
      </form>
    </Modal>
    <Modal v-if="change" :title="change.id ? '변경 수정' : '변경 추가'" @close="change = undefined">
      <form @submit.prevent="saveChange">
        <label
          >변경 파일<input v-model="change.input.path" maxlength="1000" required placeholder="예: src/tracks/list.ts"
        /></label>
        <label>변경 내용<textarea v-model="change.input.summary" rows="2" maxlength="2000" required /></label>
        <details v-if="view.evidence.length" open>
          <summary>재사용 근거 · {{ change.input.reuse.length }}</summary>
          <label v-for="e in view.evidence" :key="e.id" class="check"
            ><input v-model="change.input.reuse" type="checkbox" :value="e.id" />{{ e.location }} ·
            {{ evidenceStates[e.state] }}</label
          >
        </details>
        <label>검토한 대안<input v-model="change.input.alternative" maxlength="2000" required /></label>
        <label>대안의 비용<input v-model="change.input.cost" maxlength="2000" required /></label>
        <button class="primary" :disabled="busy">변경 저장</button>
      </form>
    </Modal>
  </section>
</template>
<style scoped>
header {
  margin: 22px 0 12px;
}
.item {
  padding: 12px 14px;
  overflow-wrap: anywhere;
}
.item + .item {
  border-top: 1px solid var(--line);
}
.item strong {
  flex: 1;
}
.item p {
  margin: 6px 0;
  white-space: pre-wrap;
}
.item small {
  display: block;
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
.tag[data-state='verified'] {
  color: #1a8a63;
}
.tag:not([data-state='verified'])[data-state] {
  color: #c0453a;
}
</style>
