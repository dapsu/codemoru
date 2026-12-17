<script setup lang="ts">
import { ref, shallowRef, computed, watch, onBeforeUnmount } from 'vue'
import {
  stages,
  providerNames,
  guidanceScopes,
  permissions,
  type AgentChoice,
  type RunStep,
  type RunProposal,
  type Stage
} from '../../shared/contracts'
import { sequence, canDelegate, guidanceConflicts, validDependencies } from './preflight'
import Modal from '../../renderer/Modal.vue'
import { studio, request } from '../../renderer/studio'
import { space, state, busy } from '../../renderer/workspace'
import { chat } from '../sessions/chat'
const props = defineProps<{
  stage: Stage
  proposal?: RunProposal
  choices: (AgentChoice & Partial<Pick<RunStep, 'stage' | 'route'>>)[]
  refs: string[]
}>()
const emit = defineEmits<{ back: []; started: [] }>()
const selected = studio.value!.versions.filter((v) => props.refs.includes(v.id))
const demo = state.value?.mode === 'demo'
const guidance = ref(studio.value!.guidance.map((g) => ({ ...g })))
const steps = ref(
  sequence(
    props.choices.map(
      (choice, i): RunStep => ({
        ...choice,
        stage: choice.stage ?? props.stage,
        mode: 'single',
        route: choice.route ?? (demo ? 'demo' : 'subscription'),
        id: String(i + 1),
        text: '',
        depends: []
      })
    )
  )
)
const task = ref(props.proposal?.text ?? '')
const strategy = ref<'single' | 'selected' | 'all'>('single')
function choose(mode: typeof strategy.value) {
  strategy.value = mode
  for (const step of steps.value) step.mode = mode === 'all' && canDelegate(step) ? 'delegated' : 'single'
}
const mismatch = computed(
  () =>
    new Set(
      steps.value.filter((s) => s.mode === 'single').map((s) => [s.provider, s.route, s.model].join('/'))
    ).size > 1
)
function role(c: AgentChoice) {
  return studio.value?.library.roles.find((r) => r.id === c.role)
}
const paid = computed(() => steps.value.some((s) => s.route === 'api'))
const delegated = computed(() => steps.value.filter((s) => s.mode === 'delegated').length)
const conflicts = computed(() => guidanceConflicts(guidance.value))
const cycle = computed(() => !validDependencies(steps.value))
const external = computed(() => steps.value.some((s) => s.skill.startsWith('superpowers:')))
const approved = ref(false),
  starting = ref(false),
  issues = ref<string[]>([])
const preview = shallowRef<RunProposal>()
const plan = computed(() => ({
  sourceId: props.proposal?.plan.sourceId,
  sourceText: task.value,
  stage: props.stage,
  spaceId: space.value!.id,
  guidance: guidance.value,
  refs: selected.filter((v) => v.kind !== 'decision').map((v) => v.id),
  decisions: selected.filter((v) => v.kind === 'decision').map((v) => v.id),
  steps: steps.value.map((s) => ({ ...s, text: [task.value, s.text].filter(Boolean).join('\n') }))
}))
let version = 0
let last: RunProposal | undefined
let queue = Promise.resolve()
function cancel() {
  if (last) void request({ kind: 'cancelProposal', id: last.id, revision: last.revision })
  last = undefined
}
onBeforeUnmount(() => {
  version++
  cancel()
})
watch(
  plan,
  (value, _, cleanup) => {
    const ticket = ++version
    preview.value = undefined
    issues.value = []
    approved.value = false
    if (!value.sourceText.trim()) {
      cancel()
      return
    }
    const timer = window.setTimeout(() => {
      queue = queue.then(async () => {
        if (ticket !== version) return
        const previous = last
        const response = await request(
          previous
            ? { kind: 'reviseProposal', id: previous.id, revision: previous.revision, plan: value }
            : { kind: 'planProposal', plan: value, text: value.sourceText }
        )
        last = response?.proposal
        if (ticket !== version) {
          cancel()
          return
        }
        if (!last) return
        preview.value = last
        issues.value = last.issues
      })
    }, 100)
    cleanup(() => clearTimeout(timer))
  },
  { immediate: true, deep: true }
)
async function start() {
  const p = preview.value
  if (!p || starting.value || p.issues.length || (external.value && !approved.value)) return
  starting.value = true
  try {
    if (
      await request({
        kind: 'confirmRun',
        id: p.id,
        revision: p.revision,
        consent: {
          sourceId: p.plan.sourceId,
          paid: paid.value,
          external: approved.value,
          delegated: p.plan.steps.filter((s) => s.mode === 'delegated').map((s) => s.id)
        }
      })
    ) {
      last = undefined
      emit('started')
    }
  } finally {
    starting.value = false
  }
}
</script>
<template>
  <Modal class="wide" :title="stages[stage] + ' · 실행 검토'" @close="emit('back')">
    <form @submit.prevent="start">
      <label
        >공통 요청<textarea
          v-model="task"
          rows="2"
          required
          maxlength="6000"
          placeholder="이번 작업의 목표를 입력하세요"
        />
      </label>
      <details>
        <summary>출처별 지침 · {{ guidance.map((g) => guidanceScopes[g.scope]).join(' / ') }}</summary>
        <small>이번 실행에만 반영됩니다. 같은 항목의 충돌은 ‘항목=값’ 형식으로 확인합니다.</small>
        <label v-for="g in guidance" :key="g.scope"
          >{{ guidanceScopes[g.scope] }} 지침<textarea v-model="g.text" rows="2" maxlength="4000" />
        </label>
        <button type="button" class="outline" @click="request({ kind: 'saveGuidance', guidance })">
          범위별 기본값으로 저장
        </button>
      </details>
      <p v-if="conflicts.length" class="error">지침 충돌 · {{ conflicts.join(', ') }}</p>
      <details v-if="selected.length">
        <summary>선택한 본문 {{ selected.length }}개 · 첨부 제외</summary>
        <div v-for="v in selected" :key="v.id">
          <b>{{ v.topic }} / {{ v.title }} v{{ v.number }}</b>
          <div class="preview">{{ v.body }}</div>
        </div>
      </details>
      <div class="row">
        <button type="button" :aria-pressed="strategy === 'single'" @click="choose('single')">
          단일 에이전트
        </button>
        <button type="button" :aria-pressed="strategy === 'selected'" @click="choose('selected')">
          선택적 위임
        </button>
        <button type="button" :aria-pressed="strategy === 'all'" @click="choose('all')">전체 위임</button>
      </div>
      <p>
        역할 {{ steps.length }}개 · 대표 1개 · 추가 {{ delegated }}개 · 예상 모델 요청 {{ steps.length }}회
      </p>
      <p v-if="mismatch" class="error">
        대표 세션의 제공사, 연결 경로와 모델을 통일하거나 다른 작업을 위임하세요.
      </p>
      <section v-for="(s, i) in steps" :key="s.id">
        <strong
          >{{ s.id }}. {{ stages[s.stage ?? stage] }} · {{ role(s)?.name }} ·
          {{ providerNames[s.provider] }} / {{ s.model || '기본 모델' }}</strong
        >
        <p>{{ role(s)?.instructions }}</p>
        <p v-if="preview?.skills[i]">
          {{ preview.skills[i]?.name }} · {{ preview.skills[i]?.source }} {{ preview.skills[i]?.version }} ·
          {{ preview.skills[i]?.method }}
        </p>
        <div class="row">
          <select
            v-model="s.mode"
            :disabled="!canDelegate(s)"
            @change="strategy = 'selected'"
            :aria-label="s.id + ' 실행 방식'"
          >
            <option value="single">단일 · 대표 세션</option>
            <option value="delegated">위임 · 개별 세션</option>
          </select>
          <select v-if="!demo" v-model="s.route" :aria-label="s.id + ' 연결 경로'">
            <option value="subscription">구독 로그인</option>
            <option value="api" :disabled="!chat?.connections?.[s.provider].enabled">API · 별도 과금</option>
          </select>
          <small>{{ permissions[s.permission] }}</small>
        </div>
        <small v-if="!canDelegate(s)">분석가는 대표 세션에서 조사 결과를 종합합니다.</small>
        <p>
          전달 · {{ providerNames[s.provider] }} / {{ s.route }} · 요청과 지침
          {{
            s.permission === 'references'
              ? selected.map((v) => v.title + ' v' + v.number).join(', ')
              : ' · 자료 없음'
          }}
          {{ s.depends.length ? ' · 선행 결과 ' + s.depends.join(', ') : '' }}
        </p>
        <input
          v-model="s.text"
          :aria-label="s.id + ' 개별 지시'"
          placeholder="추가 지시 (선택)"
          maxlength="5000"
        />
        <div v-if="steps.length > 1" class="row">
          <small>먼저 완료할 작업</small
          ><label v-for="other in steps.filter((o) => o !== s)" :key="other.id"
            ><input v-model="s.depends" type="checkbox" :value="other.id" /> {{ other.id }}.
            {{ role(other)?.name }}</label
          >
        </div>
      </section>
      <p>
        {{
          demo
            ? '모의 실행 · 외부 전송 없음'
            : '각 제공사에 요청과 지침, 선행 결과를 보냅니다. 선택 자료는 읽기 권한이 있는 역할에만 직접 보냅니다.'
        }}
      </p>
      <small
        >대표 1개 · 개별 {{ delegated }}개. 위임하면 시간과 토큰 사용량이 늘 수 있습니다. 도구와 추가 위임은
        차단됩니다.</small
      >
      <p class="error" v-if="paid">선택한 API 요청은 사용량에 따라 별도 과금됩니다.</p>
      <p v-if="cycle" class="error">작업 간 순환 의존성을 해제하세요.</p>
      <p class="error" v-for="issue in issues" :key="issue">{{ issue }}</p>
      <label v-if="external"
        ><input type="checkbox" :disabled="!preview" v-model="approved" />선택한 설치 스킬의 원본 지침 전송
        또는 직접 호출에 동의합니다.</label
      >
      <button
        class="primary"
        :disabled="
          !preview ||
          !!issues.length ||
          starting ||
          (external && !approved) ||
          busy ||
          mismatch ||
          cycle ||
          !!conflicts.length ||
          !task.trim()
        "
      >
        {{ paid ? '과금 확인 후 ' : ''
        }}{{ delegated ? delegated + '개 작업 위임 및 실행' : '단일 세션으로 실행' }}
      </button>
    </form></Modal
  >
</template>
<style scoped>
[aria-pressed='true'] {
  background: #ebeaff;
  color: #493ac1;
}
section {
  margin: 12px 0;
  padding: 14px;
  background: #f6f6fc;
  border-radius: 10px;
}
.row {
  margin: 8px 0;
  flex-wrap: wrap;
}
.row select {
  flex: 1;
  width: auto;
}
.row label {
  margin: 0;
  font-weight: 400;
}
input[type='checkbox'] {
  width: auto;
}
p {
  margin: 7px 0;
  overflow-wrap: anywhere;
}
</style>
