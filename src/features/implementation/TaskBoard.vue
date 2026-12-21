<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import Modal from '../../renderer/Modal.vue'
import { busy, space, state } from '../../renderer/workspace'
import { request, studio } from '../../renderer/studio'
import { act } from '../sessions/chat'
import {
  checkPhases,
  checkStatuses,
  providerNames,
  type CheckInput,
  type Execution,
  type ImplementationView,
  type Provider,
  type RunStep,
  type TaskResult,
  type WorkItem
} from '../../shared/contracts'
import { recommend } from '../agents/recommend'
const board = shallowRef<ImplementationView>()
const archived = computed(() => !!space.value?.archived)
const demo = computed(() => state.value?.mode === 'demo')
async function load() {
  const result = await request({ kind: 'implementation' })
  if (result?.implementation) board.value = result.implementation
}
// 개요에서 작업을 추가하거나 완료 표시를 바꾸면 다시 읽는다
watch(() => state.value?.tasks, load, { immediate: true })
const title = (id: string) => board.value?.items.find((t) => t.id === id)?.title ?? id
const versionTitle = (id: string) => {
  const v = studio.value?.versions.find((v) => v.id === id)
  return v ? v.title + ' · v' + v.number : '문서 확인 불가'
}
// 문서마다 최신 버전만 입력으로 고른다
const inputs = computed(
  () => studio.value?.versions.filter((v, i, items) => items.findIndex((x) => x.docId === v.docId) === i) ?? []
)
const roles = computed(() =>
  recommend('implementation', false, ['input']).map((c) => ({
    id: c.role,
    name: studio.value?.library.roles.find((r) => r.id === c.role)?.name ?? c.role
  }))
)

// 실행 방식은 저장하지 않는다. 창을 열 때마다 단일에서 시작한다.
const running = ref<WorkItem>()
const inputVersion = ref('')
const assistant = ref<Provider | ''>('')
const mode = ref<RunStep['mode']>('single')
const delegated = ref<string[]>([])
const outcome = ref<TaskResult>()
function open(item: WorkItem) {
  running.value = item
  inputVersion.value = inputs.value[0]?.id ?? ''
  assistant.value = ''
  mode.value = 'single'
  delegated.value = []
}
const withAssistant = computed(() => !!board.value?.linked && !!assistant.value)
const delegating = computed(() => withAssistant.value && mode.value === 'delegated')
async function execute() {
  const item = running.value
  if (!item) return
  const provider = withAssistant.value ? assistant.value : ''
  const result = await request({
    kind: 'executeTask',
    id: item.id,
    inputVersion: inputVersion.value,
    method: delegating.value ? 'delegated' : 'single',
    assistant: provider
      ? { provider, model: demo.value ? 'Loopbox' : '', delegated: delegating.value ? delegated.value : [] }
      : undefined
  })
  if (!result) return
  board.value = result.implementation
  outcome.value = result.taskResult
  running.value = undefined
  // 새 대표·개별 세션이 생겼을 수 있다
  if (result.taskResult?.runId) void act({ kind: 'list' })
}

const linking = ref<WorkItem>()
const depends = ref<string[]>([])
function openLinks(item: WorkItem) {
  linking.value = item
  depends.value = [...item.depends]
}
async function saveLinks() {
  if (!linking.value) return
  const result = await request({ kind: 'linkTask', id: linking.value.id, depends: depends.value })
  if (!result) return
  board.value = result.implementation
  linking.value = undefined
}

const checking = ref<Execution>()
const check = ref<CheckInput>({ phase: 'reproduce', command: '', exitCode: null, reason: '' })
const ran = ref(false)
function openCheck(e: Execution) {
  checking.value = e
  ran.value = e.status === 'started'
  check.value = { phase: 'reproduce', command: '', exitCode: ran.value ? 0 : null, reason: '' }
}
async function saveCheck() {
  if (!checking.value) return
  const input = { ...check.value, exitCode: ran.value ? Number(check.value.exitCode ?? 0) : null }
  const result = await request({ kind: 'recordCheck', executionId: checking.value.id, input })
  if (!result) return
  board.value = result.implementation
  checking.value = undefined
}
</script>
<template>
  <section v-if="board">
    <header>
      <h2>구현 기록</h2>
      <small v-if="board.code"
        >HEAD {{ board.code.head.slice(0, 7) }} · 변경 파일 {{ board.code.files.length }}개</small
      >
      <small v-else>{{ board.linked ? '코드 상태를 읽을 수 없음' : '워크트리 미연결' }}</small>
      <button class="outline" :disabled="busy" @click="load">코드 상태 새로고침</button>
    </header>
    <p v-if="!board.linked" class="card note">
      워크트리가 연결되지 않아 계획만 저장할 수 있습니다. 오른쪽 작업 환경에서 워크트리를 연결하면 코드
      상태와 검사 결과를 기록할 수 있습니다.
    </p>
    <details v-else-if="board.code?.files.length" class="card note">
      <summary>지금 변경된 파일</summary>
      <p v-for="f in board.code.files" :key="f">{{ f }}</p>
    </details>
    <p v-if="outcome" class="card note" role="status">
      {{
        outcome.status === 'waiting'
          ? '선행 작업이 끝나지 않아 시작하지 않았습니다: ' + outcome.blocked.map(title).join(', ')
          : outcome.status === 'planned'
            ? '워크트리가 없어 계획만 저장했습니다. 추가 세션 0개.'
            : '실행 기록을 시작했습니다. 추가 세션 ' + outcome.sessions + '개 · 앱이 쓴 파일 ' + outcome.writes + '개.'
      }}
    </p>
    <section class="card">
      <div v-for="item in board.items" :key="item.id" class="item">
        <div class="row">
          <strong>{{ item.title }}</strong>
          <span v-if="item.done" class="tag">완료 표시</span>
          <span v-if="item.blocked.length" class="tag wait">선행 대기</span>
          <button v-if="!archived" @click="openLinks(item)">선행 작업</button>
          <button v-if="!archived" class="outline" @click="open(item)">
            {{ board.linked ? '실행' : '계획 저장' }}
          </button>
        </div>
        <small v-if="item.depends.length">선행: {{ item.depends.map(title).join(', ') }}</small>
        <div v-for="e in item.executions" :key="e.id" class="execution">
          <div class="row">
            <small
              >{{ e.createdAt.slice(0, 10) }} · {{ e.status === 'planned' ? '계획만 저장' : '실행 기록' }} ·
              {{ e.mode === 'delegated' ? '위임 ' + e.sessions + '개' : '단일' }} ·
              {{ versionTitle(e.inputVersion) }}
              {{ e.head ? '· HEAD ' + e.head.slice(0, 7) : '' }}{{ e.runId ? ' · AI 제안 실행 연결됨' : '' }}</small
            >
            <button v-if="!archived" @click="openCheck(e)">검사 기록</button>
          </div>
          <p v-for="c in e.checks" :key="c.id">
            <span class="tag" :data-status="c.current || c.status === 'notRun' ? c.status : 'old'">{{
              checkStatuses[c.status]
            }}</span>
            {{ checkPhases[c.phase] }} · {{ c.command || '명령 없음' }}
            {{ c.exitCode === null ? '· ' + c.reason : '· 종료 코드 ' + c.exitCode }}
            <small v-if="c.status !== 'notRun'"
              >{{ c.current ? '현재 코드 기준' : '이후 코드가 바뀜 · 지난 기록' }} · 변경 파일
              {{ c.files.length }}개</small
            >
          </p>
          <p v-if="!e.checks.length" class="empty">기록한 검사가 없습니다. 실행하지 않은 검사는 통과가 아닙니다.</p>
        </div>
      </div>
      <p v-if="!board.items.length" class="empty">
        위 작업 목록에서 구현 단계 작업을 추가하면 실행 방식과 검증을 기록할 수 있습니다.
      </p>
    </section>

    <Modal v-if="running" :title="board.linked ? '구현 실행 확인' : '구현 계획 저장'" @close="running = undefined">
      <form @submit.prevent="execute">
        <b>{{ running.title }}</b>
        <p v-if="running.blocked.length" class="error">
          선행 작업이 끝나지 않았습니다: {{ running.blocked.map(title).join(', ') }}
        </p>
        <label
          >입력 문서<select v-model="inputVersion" required>
            <option v-for="v in inputs" :key="v.id" :value="v.id">
              {{ v.topic }} / {{ v.title }} · v{{ v.number }}{{ v.approved ? ' · 승인됨' : '' }}
            </option>
          </select></label
        >
        <p v-if="!inputs.length" class="error">입력으로 쓸 산출물이 없습니다. 설계서나 결정을 먼저 저장하세요.</p>
        <template v-if="board.linked">
          <label
            >AI 제안 세션<select v-model="assistant">
              <option value="">없음 · 기록만</option>
              <option v-for="(name, k) in providerNames" :key="k" :value="k">
                {{ name }} · {{ demo ? '데모' : '구독 로그인' }}
              </option>
            </select></label
          >
          <label v-if="withAssistant"
            >실행 방식<select v-model="mode">
              <option value="single">단일 세션</option>
              <option value="delegated">선택한 역할만 위임</option>
            </select></label
          >
          <template v-if="delegating">
            <label v-for="r in roles" :key="r.id" class="check"
              ><input v-model="delegated" type="checkbox" :value="r.id" />{{ r.name }}</label
            >
          </template>
          <small v-if="withAssistant"
            >대표 세션 1개와 추가 세션 {{ delegating ? delegated.length : 0 }}개를 만듭니다. 연결이 대화
            전용이라 AI의 답은 제안으로만 남고, 파일 변경이나 검사 통과로 기록하지 않습니다.</small
          >
          <small v-else>세션을 만들지 않고 지금 코드 상태로 실행 기록만 시작합니다.</small>
        </template>
        <small v-else>워크트리가 없어 계획만 저장합니다. 세션과 파일 변경은 없습니다.</small>
        <small>앱은 파일을 고치거나 커밋하지 않습니다. 닫으면 아무것도 시작하지 않습니다.</small>
        <button
          class="primary"
          :disabled="busy || !inputVersion || !!running.blocked.length || (delegating && !delegated.length)"
        >
          {{ board.linked ? '실행 시작' : '계획 저장' }}
        </button>
      </form>
    </Modal>
    <Modal v-if="linking" title="선행 작업" @close="linking = undefined">
      <form @submit.prevent="saveLinks">
        <b>{{ linking.title }}</b>
        <label v-for="t in board.items.filter((t) => t.id !== linking?.id)" :key="t.id" class="check"
          ><input v-model="depends" type="checkbox" :value="t.id" />{{ t.title }}</label
        >
        <small>선행 작업에 완료 표시가 없으면 이 작업은 시작하지 않습니다.</small>
        <button class="primary" :disabled="busy">선행 작업 저장</button>
      </form>
    </Modal>
    <Modal v-if="checking" title="검사 기록" @close="checking = undefined">
      <form @submit.prevent="saveCheck">
        <label
          >단계<select v-model="check.phase">
            <option v-for="(name, k) in checkPhases" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
        <label
          >검사 명령 또는 검토 대상<input v-model="check.command" maxlength="1000" :required="ran" placeholder="예: pnpm test"
        /></label>
        <label class="check"
          ><input v-model="ran" type="checkbox" :disabled="checking.status !== 'started'" />직접 실행해 결과를
          확인했습니다</label
        >
        <label v-if="ran"
          >종료 코드<input v-model.number="check.exitCode" type="number" min="0" max="255" required
        /></label>
        <label v-else>실행하지 않은 이유<input v-model="check.reason" maxlength="2000" required /></label>
        <small
          >앱은 명령을 실행하지 않습니다. 결과는 지금 코드 상태에 묶여 기록되고, 코드가 바뀌면 지난 기록으로
          표시됩니다.</small
        >
        <button class="primary" :disabled="busy">검사 기록 저장</button>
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
.execution {
  margin-top: 8px;
  padding: 8px 10px;
  background: #f7f7fc;
  border-radius: 10px;
}
.execution small {
  flex: 1;
}
.execution p {
  margin: 6px 0;
}
.check {
  display: flex;
  gap: 6px;
  align-items: center;
}
.check input {
  width: auto;
}
.tag[data-status='passed'] {
  color: #1a8a63;
}
.tag[data-status='failed'],
.tag.wait {
  color: #c0453a;
}
.tag[data-status='old'] {
  color: var(--muted);
  text-decoration: line-through;
}
</style>
