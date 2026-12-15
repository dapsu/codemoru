<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  stages,
  providerNames,
  guidanceScopes,
  permissions,
  type AgentChoice,
  type RunStep,
  type Stage
} from '../../shared/contracts'
import { guidanceConflicts, validDependencies } from './preflight'
import Modal from '../../renderer/Modal.vue'
import { studio, request } from '../../renderer/studio'
import { space, state, busy } from '../../renderer/workspace'
import { chat } from '../sessions/chat'
const props = defineProps<{ stage: Stage; choices: AgentChoice[]; refs: string[] }>()
const emit = defineEmits<{ back: []; started: [] }>()
const selected = studio.value!.versions.filter((v) => props.refs.includes(v.id))
const demo = state.value?.mode === 'demo'
const guidance = ref(studio.value!.guidance.map((g) => ({ ...g })))
const steps = ref<RunStep[]>(
  props.choices.map((choice, i) => {
    const prior = props.choices.slice(0, i).map((_, index) => String(index + 1))
    const depends =
      choice.role === 'analyst' ? prior : props.stage === 'analysis' || !i ? [] : prior.slice(-1)
    return {
      ...choice,
      mode: 'single',
      route: demo ? 'demo' : 'subscription',
      id: String(i + 1),
      text: '',
      depends
    }
  })
)
const task = ref('')
function role(c: AgentChoice) {
  return studio.value?.library.roles.find((r) => r.id === c.role)
}
const paid = computed(() => steps.value.some((s) => s.route === 'api'))
const delegated = computed(() => steps.value.filter((s) => s.mode === 'delegated').length)
const conflicts = computed(() => guidanceConflicts(guidance.value))
const cycle = computed(() => !validDependencies(steps.value))
async function start() {
  const plan = {
    stage: props.stage,
    spaceId: space.value!.id,
    guidance: guidance.value,
    refs: selected.filter((v) => v.kind !== 'decision').map((v) => v.id),
    decisions: selected.filter((v) => v.kind === 'decision').map((v) => v.id),
    steps: steps.value.map((s) => ({ ...s, text: [task.value, s.text].filter(Boolean).join('\n') }))
  }
  if (await request({ kind: 'startRun', plan })) emit('started')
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
      <section v-for="s in steps" :key="s.id">
        <strong
          >{{ s.id }}. {{ role(s)?.name }} · {{ providerNames[s.provider] }} /
          {{ s.model || '기본 모델' }}</strong
        >
        <p>{{ role(s)?.instructions }} {{ s.skill }}</p>
        <div class="row">
          <select v-model="s.mode" :aria-label="s.id + ' 실행 방식'">
            <option value="single">단일 · 대표 세션</option>
            <option value="delegated">위임 · 개별 세션</option>
          </select>
          <select v-if="!demo" v-model="s.route" :aria-label="s.id + ' 연결 경로'">
            <option value="subscription">구독 로그인</option>
            <option value="api" :disabled="!chat?.connections?.[s.provider].enabled">API · 별도 과금</option>
          </select>
          <small>{{ permissions[s.permission] }}</small>
        </div>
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
      <button class="primary" :disabled="busy || cycle || !!conflicts.length || !task.trim()">
        {{ paid ? '과금 확인 후 ' : ''
        }}{{ delegated ? delegated + '개 작업 위임 및 실행' : '단일 세션으로 실행' }}
      </button>
    </form></Modal
  >
</template>
<style scoped>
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
