<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import Modal from '../../renderer/Modal.vue'
import { api, busy, run, space } from '../../renderer/workspace'
import { request, studio } from '../../renderer/studio'
import {
  findingCategories,
  findingStatuses,
  reviewStates,
  severities,
  type FindingInput,
  type Review,
  type ReviewFinding,
  type ReviewView,
  type StudioAction
} from '../../shared/contracts'
const board = shallowRef<ReviewView>()
const archived = computed(() => !!space.value?.archived)
const baseRef = ref('')
const untracked = ref<string[]>([])
const performance = ref(false)
const security = ref(false)
function accept(view?: ReviewView) {
  if (!view) return false
  board.value = view
  if (!view.baseRefs.includes(baseRef.value))
    baseRef.value = view.reviews[0]?.baseRef || view.suggestedBase || view.baseRefs[0] || ''
  untracked.value = untracked.value.filter((f) => view.candidates.includes(f))
  return true
}
async function load() {
  accept(
    (await request({ kind: 'review', performance: performance.value, security: security.value }))?.review
  )
}
void load()
// 리뷰 기록을 바꾼 뒤에는 고른 추가 역할이 유지되도록 다시 읽는다
async function send(action: StudioAction) {
  const result = await request(action)
  if (!result) return false
  accept(result.review)
  if (performance.value || security.value) await load()
  return true
}
const latest = computed(() => board.value?.reviews[0])
const roleName = (id: string) => studio.value?.library.roles.find((r) => r.id === id)?.name ?? id
const taskTitle = (id: string | null) => (id ? '구현 작업으로 등록됨' : '')

async function start() {
  if (await send({ kind: 'startReview', baseRef: baseRef.value, untracked: untracked.value }))
    untracked.value = []
}
const adding = ref<{ id?: string; input: FindingInput }>()
function edit(f?: ReviewFinding) {
  adding.value = f
    ? { id: f.id, input: { category: f.category, severity: f.severity, location: f.location, evidence: f.evidence } }
    : { input: { category: 'spec', severity: 'major', location: '', evidence: '' } }
}
async function saveFinding() {
  if (!adding.value || !latest.value) return
  if (await send({ kind: 'saveFinding', reviewId: latest.value.id, ...adding.value })) adding.value = undefined
}
const excluding = ref<ReviewFinding>()
const reason = ref('')
async function exclude() {
  if (!excluding.value) return
  if (await send({ kind: 'excludeFinding', id: excluding.value.id, reason: reason.value })) {
    excluding.value = undefined
    reason.value = ''
  }
}
async function requestFix(f: ReviewFinding) {
  // 구현 작업이 새로 생긴다. 실행은 구현 탭에서 사용자가 따로 시작한다
  if (await send({ kind: 'requestFix', id: f.id })) await run(api.workspace({}))
}
const pending = (f: ReviewFinding) => f.status === 'open' || f.status === 'fixRequested'
const summary = (r: Review) =>
  r.createdAt.slice(0, 10) + ' · 기준 ' + r.baseRef + ' ' + r.base.slice(0, 7) + ' → HEAD ' + r.head.slice(0, 7)
</script>
<template>
  <section v-if="board">
    <header>
      <h2>리뷰 대상</h2>
      <span class="tag" :data-state="board.state">{{ reviewStates[board.state] }}</span>
      <button class="outline" :disabled="busy" @click="load">대상 다시 확인</button>
    </header>
    <p v-if="!board.linked" class="card note">
      워크트리가 연결되지 않아 리뷰 대상을 확인할 수 없습니다. 오른쪽 작업 환경에서 워크트리를 연결하면 구현
      단계를 거치지 않아도 리뷰를 시작할 수 있습니다.
    </p>
    <form v-else-if="!archived" class="card note" @submit.prevent="start">
      <label
        >기준 브랜치<select v-model="baseRef" required>
          <option v-for="name in board.baseRefs" :key="name" :value="name">{{ name }}</option>
        </select></label
      >
      <details v-if="board.candidates.length">
        <summary>내용을 포함할 미추적 파일 · {{ untracked.length }}</summary>
        <label v-for="f in board.candidates" :key="f" class="check"
          ><input v-model="untracked" type="checkbox" :value="f" />{{ f }}</label
        >
      </details>
      <small
        >기준 커밋, HEAD, 인덱스, 작업 파일과 고른 미추적 파일의 내용 지문을 남깁니다. 환경 파일 같은 민감
        파일은 읽지 않습니다. 앱은 파일을 고치거나 커밋하지 않습니다.</small
      >
      <button class="primary" :disabled="busy || !baseRef">
        {{ latest ? '재검토 시작' : '리뷰 시작' }}
      </button>
    </form>
    <p v-if="board.stale && latest" class="card note error" role="status">
      리뷰한 뒤 대상이 바뀌었습니다. 지금 코드 기준으로 보려면 재검토를 시작하세요.
    </p>

    <header>
      <h2>검토 역할 추천</h2>
      <label class="check"><input v-model="performance" type="checkbox" @change="load" />성능</label>
      <label class="check"><input v-model="security" type="checkbox" @change="load" />보안</label>
    </header>
    <section class="card note">
      <p v-for="r in board.roles" :key="r.role">
        <b>{{ roleName(r.role) }}</b> · {{ r.reason }}
      </p>
      <small
        >AI 검토는 위 작업 목록의 에이전트 구성에서 리뷰 단계로 실행합니다. 연결이 대화 전용이라 AI의 답은
        참고용 제안이며, 지적 사항은 직접 확인한 것만 기록하세요.</small
      >
    </section>

    <template v-for="(r, i) in board.reviews" :key="r.id">
      <header>
        <h2>{{ i ? '지난 리뷰' : '현재 리뷰' }}</h2>
        <small>{{ summary(r) }}</small>
        <button v-if="!i && !archived" @click="edit()">지적 추가</button>
        <button v-if="!archived" class="outline" :disabled="busy" @click="send({ kind: 'saveReviewReport', reviewId: r.id })">
          보고서 저장
        </button>
      </header>
      <section class="card">
        <details class="item">
          <summary>
            변경 파일 {{ r.files.length + r.untracked.length }}개 · 확인하지 않은 범위 {{ r.skipped.length }}개
          </summary>
          <p v-for="f in r.files" :key="f">{{ f }}</p>
          <p v-for="f in r.untracked" :key="f">{{ f }} · 미추적</p>
          <p v-for="s in r.skipped" :key="s.path" class="skipped">{{ s.path }} · {{ s.reason }}</p>
        </details>
        <div v-for="f in r.findings" :key="f.id" class="item">
          <div class="row">
            <span class="tag" :data-severity="f.severity">{{ severities[f.severity] }}</span>
            <span class="tag">{{ findingCategories[f.category] }}</span>
            <strong>{{ f.location }}</strong>
            <span class="tag">{{ findingStatuses[f.status] }}</span>
          </div>
          <p>{{ f.evidence }}</p>
          <small v-if="f.reason">제외 이유: {{ f.reason }}</small>
          <small v-if="f.taskId">{{ taskTitle(f.taskId) }} · 구현 탭에서 실행 방식을 새로 정합니다</small>
          <div v-if="!archived" class="row">
            <template v-if="f.status === 'open'">
              <button v-if="!i" @click="edit(f)">수정</button>
              <button class="outline" :disabled="busy" @click="requestFix(f)">수정 요청</button>
              <button @click="excluding = f">제외</button>
            </template>
            <button
              v-if="i && pending(f)"
              class="outline"
              :disabled="busy"
              @click="send({ kind: 'resolveFinding', id: f.id })"
            >
              재검토에서 해결로 기록
            </button>
          </div>
        </div>
        <p v-if="!r.findings.length" class="empty">기록한 지적 사항이 없습니다.</p>
      </section>
    </template>

    <Modal v-if="adding" :title="adding.id ? '지적 수정' : '지적 추가'" @close="adding = undefined">
      <form @submit.prevent="saveFinding">
        <label
          >검토 구분<select v-model="adding.input.category">
            <option v-for="(name, k) in findingCategories" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
        <label
          >심각도<select v-model="adding.input.severity">
            <option v-for="(name, k) in severities" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
        <label>근거<textarea v-model="adding.input.evidence" rows="3" maxlength="4000" required /></label>
        <label
          >위치<input v-model="adding.input.location" maxlength="1000" required placeholder="예: src/tracks/filter.ts:12"
        /></label>
        <button class="primary" :disabled="busy || !adding.input.location.trim() || !adding.input.evidence.trim()">
          지적 저장
        </button>
      </form>
    </Modal>
    <Modal v-if="excluding" title="지적 제외" @close="excluding = undefined">
      <form @submit.prevent="exclude">
        <b>{{ excluding.location }}</b>
        <label>제외 이유<input v-model="reason" maxlength="2000" required /></label>
        <button class="primary" :disabled="busy || !reason.trim()">제외로 기록</button>
      </form>
    </Modal>
  </section>
</template>
<style scoped>
header {
  margin: 22px 0 12px;
}
.note {
  padding: 12px 14px;
  margin-bottom: 10px;
  overflow-wrap: anywhere;
  display: grid;
  gap: 8px;
}
.note p {
  margin: 0;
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
.skipped {
  color: var(--muted);
}
.check {
  display: flex;
  gap: 6px;
  align-items: center;
  white-space: nowrap;
}
.check input {
  width: auto;
}
.tag[data-state='current'] {
  color: #1a8a63;
}
.tag[data-state='changed'],
.tag[data-state='unreadable'],
.tag[data-severity='critical'] {
  color: #c0453a;
}
</style>
