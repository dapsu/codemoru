<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUp, ArrowDown, X, Plus } from '@lucide/vue'
import {
  permissions,
  providerNames,
  stages,
  type AgentChoice,
  type Stage,
  type Permission
} from '../../shared/contracts'
import RunSetup from '../runs/RunSetup.vue'
import Modal from '../../renderer/Modal.vue'
import { space, state, busy } from '../../renderer/workspace'
import { studio, request } from '../../renderer/studio'
import { chat, act } from '../sessions/chat'
import { recommend, skillOptions } from './recommend'
const props = defineProps<{ initial?: Stage }>()
const emit = defineEmits<{ close: [] }>()
const review = ref(false)
const stage = ref(props.initial ?? space.value?.stage ?? 'analysis')
const ui = ref(false),
  refs = ref<string[]>([])
const choices = ref<AgentChoice[]>([])
const unusedRefs = computed(
  () => refs.value.length > 0 && choices.value.every((c) => c.permission === 'conversation')
)
const library = computed(() => studio.value?.library)
const preset = ref(''),
  roleName = ref(''),
  instructions = ref(''),
  tools = ref<Permission[]>(['conversation'])
const demo = state.value?.mode === 'demo'
function reset() {
  choices.value = recommend(stage.value, ui.value, refs.value)
}
reset()
function role(c: AgentChoice) {
  return library.value?.roles.find((r) => r.id === c.role)
}
function changeRole(c: AgentChoice) {
  c.permission = role(c)!.tools[0]
}
function move(i: number, by: number) {
  choices.value.splice(i + by, 0, ...choices.value.splice(i, 1))
}
function apply(name: string) {
  const item = library.value?.presets.find((p) => p.name === name)
  if (item) {
    choices.value = item.choices.map((c) => ({ ...c }))
    preset.value = name
  }
}
async function create() {
  if (
    await request({
      kind: 'createRole',
      name: roleName.value,
      instructions: instructions.value,
      tools: tools.value
    })
  ) {
    roleName.value = ''
    instructions.value = ''
    tools.value = ['conversation']
  }
}
function skills(c: AgentChoice) {
  return skillOptions(chat.value?.connections?.[c.provider].skills ?? [], state.value!.mode)
}
function models(c: AgentChoice) {
  return demo
    ? [{ value: 'Loopbox', displayName: 'Loopbox' }]
    : (chat.value?.connections?.[c.provider].models ?? [])
}
</script>
<template>
  <Modal class="wide" title="에이전트 라이브러리" @close="emit('close')">
    <div class="row">
      <select v-model="stage" aria-label="업무 단계" @change="reset">
        <option v-for="(label, k) in stages" :value="k" :key="k">{{ label }}</option>
      </select>
      <label><input type="checkbox" v-model="ui" @change="reset" /> UI 변경</label>
      <button class="outline" @click="reset">다시 추천</button>
    </div>
    <details v-if="studio?.versions.length">
      <summary>참조 자료와 결정 · {{ refs.length }}</summary>
      <label v-for="v in studio.versions" :key="v.id" class="item"
        ><input type="checkbox" v-model="refs" :value="v.id" /> {{ v.topic }} / {{ v.title }} · v{{
          v.number
        }}
        {{ v.approved ? '승인됨' : '' }}</label
      >
      <small>자료 선택 후 다시 추천하면 구성에 반영됩니다.</small>
    </details>
    <details>
      <summary>역할 지침과 사용자 역할 추가</summary>
      <p v-for="r in library?.roles" :key="r.id">
        <b>{{ r.name }}</b> · {{ r.instructions }}
        <small>{{ r.tools.map((t) => permissions[t]).join(' / ') }}</small>
      </p>
      <form @submit.prevent="create">
        <label>역할 이름<input v-model="roleName" maxlength="60" required /></label>
        <label>역할 지침<textarea v-model="instructions" required maxlength="4000" /></label>
        <div class="row">
          <label v-for="(name, k) in permissions" :key="k"
            ><input type="checkbox" v-model="tools" :value="k" /> {{ name }}</label
          >
          <button class="outline" :disabled="!tools.length || busy">역할 추가</button>
        </div>
      </form>
    </details>
    <div class="row" v-if="library?.presets.length">
      프리셋<button class="outline" v-for="p in library.presets" :key="p.name" @click="apply(p.name)">
        {{ p.name }}
      </button>
    </div>
    <div class="row" v-if="!demo">
      <button
        v-for="(name, k) in providerNames"
        :key="k"
        @click="act({ kind: 'probe', provider: k, route: 'subscription' })"
      >
        {{ name }} · {{ chat?.connections?.[k].subscriptionConnected ? '연결됨' : '연결 확인' }}
      </button>
    </div>
    <section v-for="(c, i) in choices" :key="i" class="choice">
      <div class="row">
        <strong>{{ i + 1 }}</strong>
        <select v-model="c.role" aria-label="역할" @change="changeRole(c)">
          <option v-for="r in library?.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
        <select v-model="c.permission" aria-label="실행 권한">
          <option v-for="t in role(c)?.tools" :key="t" :value="t" :disabled="t === 'write'">
            {{ permissions[t] }}{{ t === 'write' ? ' · 미지원' : '' }}
          </option>
        </select>
        <button title="앞으로" :disabled="!i" @click="move(i, -1)"><ArrowUp /></button
        ><button title="뒤로" :disabled="i === choices.length - 1" @click="move(i, 1)"><ArrowDown /></button
        ><button title="역할 제외" @click="choices.splice(i, 1)"><X /></button>
      </div>
      <div class="row">
        <select v-model="c.provider" aria-label="제공사" @change="c.model = ''">
          <option v-for="(name, k) in providerNames" :key="k" :value="k">{{ name }}</option>
        </select>
        <select v-model="c.model" aria-label="실행 모델">
          <option value="">기본 모델</option>
          <option v-for="m in models(c)" :value="m.value" :key="m.value">{{ m.displayName }}</option>
          <option v-if="c.model && !models(c).some((m) => m.value === c.model)" :value="c.model" disabled>
            {{ c.model }} · 미확인
          </option>
        </select>
        <select v-model="c.skill" aria-label="스킬">
          <option value="">스킬 없음</option>
          <option v-for="s in skills(c)" :key="s.key" :value="s.key" :disabled="!!s.reason">
            {{ s.source }} {{ s.version }} / {{ s.name }} {{ s.reason }}
          </option>
        </select>
      </div>
      <small>{{ role(c)?.instructions }}</small>
    </section>
    <button v-if="choices.length < 20" @click="choices.push(recommend(stage, ui, refs)[0])">
      <Plus />역할 추가
    </button>
    <div class="row">
      <input v-model="preset" placeholder="프리셋 이름" maxlength="60" /><button
        class="outline"
        :disabled="!preset.trim() || !choices.length || busy"
        @click="request({ kind: 'savePreset', name: preset, choices })"
      >
        {{ library?.presets.some((p) => p.name === preset.trim()) ? '프리셋 갱신' : '프리셋 저장' }}
      </button>
    </div>
    <small>위임 동의는 저장되지 않습니다. 중첩 위임과 자동 커밋은 차단됩니다.</small>
    <p v-if="unusedRefs" class="error">참조를 전달할 역할의 실행 권한을 ‘선택 자료 읽기’로 바꿔 주세요.</p>
    <button
      class="primary next"
      :disabled="
        unusedRefs || !library || !choices.length || busy || choices.some((c) => c.permission === 'write')
      "
      @click="review = true"
    >
      실행 방식과 요청 설정
    </button>
    <RunSetup
      v-if="review"
      :stage="stage"
      :choices="choices"
      :refs="refs"
      @back="review = false"
      @started="emit('close')"
    />
  </Modal>
</template>
<style scoped>
.next {
  width: 100%;
  margin-top: 16px;
}
.choice {
  padding: 12px 14px;
  background: #f7f7fc;
  border: 1px solid var(--line);
  border-radius: 12px;
  margin: 10px 0;
}
.row {
  margin: 8px 0;
}
.row select {
  min-width: 0;
  flex: 1;
}
.row select:last-of-type {
  flex: 1.6;
}
.row button,
.row label {
  white-space: nowrap;
}
input[type='checkbox'] {
  width: auto;
}
.item {
  display: block;
  padding: 5px 0;
}
p {
  overflow-wrap: anywhere;
}
</style>
