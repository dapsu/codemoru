<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUp, ArrowDown, X, Plus } from '@lucide/vue'
import {
  permissions,
  providerNames,
  stages,
  type SkillOption,
  type AgentChoice,
  type RunProposal,
  type RunStep,
  type Stage,
  type Permission
} from '../../shared/contracts'
import RoleLibrary from './RoleLibrary.vue'
import { classifyRequest } from './intent'
import RunSetup from '../runs/RunSetup.vue'
import Modal from '../../renderer/Modal.vue'
import { space, state, busy } from '../../renderer/workspace'
import { studio, request } from '../../renderer/studio'
import { chat, act } from '../sessions/chat'
import { recommend, skillOptions, defaultsFor, resolveSkill } from './recommend'
const props = defineProps<{ initial?: Stage; proposal?: RunProposal }>()
const emit = defineEmits<{ close: []; started: [] }>()
const review = ref(false)
const stage = ref(props.proposal?.plan.stage ?? props.initial ?? space.value?.stage ?? 'analysis')
const origin = props.proposal
const ui = ref(origin?.intent.ui ?? false),
  refs = ref(origin ? [...origin.plan.refs, ...origin.plan.decisions] : [])
type Choice = AgentChoice & Partial<Pick<RunStep, 'stage' | 'route'>>
const choices = ref<Choice[]>(origin?.plan.steps.map((s) => ({ ...s })) ?? [])
const unusedRefs = computed(
  () => refs.value.length > 0 && choices.value.every((c) => c.permission === 'conversation')
)
const library = computed(() => studio.value?.library)
const preset = ref(''),
  roleName = ref(''),
  instructions = ref(''),
  tools = ref<Permission[]>(['conversation'])
const demo = state.value?.mode === 'demo'
const pinned = new WeakSet<AgentChoice>()
const fromPreset = new WeakSet<AgentChoice>()
function pin(c: AgentChoice) {
  pinned.add(c)
  fromPreset.delete(c)
}
function reset() {
  const keep = choices.value.filter((c) => pinned.has(c))
  const stagesToUse = origin && stage.value === origin.plan.stage ? origin.intent.stages : [stage.value]
  const next = stagesToUse.flatMap((stage) =>
    recommend(stage, ui.value, refs.value)
      .filter(
        (c) =>
          c.role !== 'service-research' ||
          !origin?.intent.debug ||
          origin.plan.steps.some((s) => s.role === c.role)
      )
      .map((choice) => {
        const c = defaultsFor(choice, library.value, origin?.intent.debug)
        const base = origin?.plan.steps[0]
        return {
          ...c,
          stage,
          ...(base ? { provider: base.provider, model: base.model, route: base.route } : {})
        }
      })
  )
  choices.value = next
    .map((c) => keep.find((x) => x.role === c.role && (!x.stage || x.stage === c.stage)) ?? c)
    .concat(keep.filter((x) => !next.some((c) => c.role === x.role)))
}
if (!origin) reset()
watch(
  () => !!library.value,
  (ready) => {
    if (ready && !origin) reset()
  }
)
function selection(c: AgentChoice) {
  const fromDefault = library.value?.defaults[c.role]?.skill
  const picks = fromPreset.has(c)
    ? { preset: c.skill }
    : pinned.has(c)
      ? { request: c.skill }
      : { user: fromDefault }
  return resolveSkill(c.role, origin?.intent ?? classifyRequest('', stage.value), picks, skills(c))
}
function role(c: AgentChoice) {
  return library.value?.roles.find((r) => r.id === c.role)
}
function changeRole(c: AgentChoice) {
  Object.assign(c, defaultsFor({ ...c, permission: role(c)!.tools[0] }, library.value, origin?.intent.debug))
}
function move(i: number, by: number) {
  choices.value.splice(i + by, 0, ...choices.value.splice(i, 1))
}
function apply(name: string) {
  const item = library.value?.presets.find((p) => p.name === name)
  if (item) {
    choices.value = item.choices.map((c) => ({ ...c }))
    choices.value.forEach((c) => {
      pinned.add(c)
      fromPreset.add(c)
      c.permission = role(c)?.tools.includes('conversation') ? 'conversation' : role(c)!.tools[0]
    })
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
const available = ref<Record<string, SkillOption[]>>({})
const defaultRoute = demo ? 'demo' : 'subscription'
function lookup(c: Choice) {
  return [c.provider, c.route ?? defaultRoute, c.model].join('/')
}
let fetching = 0
async function refreshSkills() {
  const ticket = ++fetching
  const options: Record<string, SkillOption[]> = {}
  const inputs = [
    ...(['codex', 'claude'] as const).map(
      (provider) => ({ provider, model: '', route: defaultRoute }) as const
    ),
    ...choices.value
  ]
  for (const c of inputs) {
    const { provider, model } = c,
      route = c.route ?? defaultRoute
    const key = [provider, route, model].join('/')
    if (options[key]) continue
    const response = await request({ kind: 'listSkills', provider, model, route })
    if (ticket !== fetching) return
    if (response?.skills) {
      options[key] = response.skills
      if (!model && route === defaultRoute) options[provider] = response.skills
    }
  }
  available.value = options
}
async function connectSkills() {
  if (await request({ kind: 'connectSkills' })) await refreshSkills()
}
async function probe(provider: AgentChoice['provider']) {
  await act({ kind: 'probe', provider, route: 'subscription' })
  await refreshSkills()
}
watch(() => choices.value.map(lookup).join('|'), refreshSkills, { immediate: true })
function skills(c: Choice) {
  if (available.value[lookup(c)]) return available.value[lookup(c)]
  return skillOptions(chat.value?.connections?.[c.provider].skills ?? [], state.value!.mode)
}
function started() {
  emit('started')
  emit('close')
}
function addRole() {
  const choice = defaultsFor(recommend(stage.value, ui.value, refs.value)[0], library.value)
  choices.value.push({ ...choice, stage: stage.value })
  pin(choices.value.at(-1)!)
}
function models(c: AgentChoice) {
  return demo
    ? [{ value: 'Loopbox', displayName: 'Loopbox' }]
    : (chat.value?.connections?.[c.provider].models ?? [])
}
</script>
<template>
  <Modal class="wide" title="에이전트 라이브러리" @close="emit('close')">
    <button v-if="!demo" @click="connectSkills">Superpowers 설치 폴더 연결</button>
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
    <RoleLibrary v-if="library" :options="available" @saved="reset" />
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
      <button v-for="(name, k) in providerNames" :key="k" @click="probe(k)">
        {{ name }} · {{ chat?.connections?.[k].subscriptionConnected ? '연결됨' : '연결 확인' }}
      </button>
    </div>
    <section v-for="(c, i) in choices" :key="i" class="choice" @change="pin(c)">
      <div class="row">
        <strong>{{ i + 1 }} {{ c.stage && origin ? stages[c.stage] : '' }}</strong>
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
          <option v-if="c.skill && !skills(c).some((s) => s.key === c.skill)" disabled :value="c.skill">
            재선택 필요
          </option>
          <option v-for="s in skills(c)" :key="s.key" :value="s.key" :disabled="!!s.reason">
            {{ s.source }} {{ s.version }} / {{ s.name }} {{ s.reason }}
          </option>
        </select>
      </div>
      <small>{{ role(c)?.instructions }}</small>
      <small :class="{ error: !selection(c).available }"> · {{ selection(c).reason }}</small>
    </section>
    <button v-if="choices.length < 20" @click="addRole"><Plus />역할 추가</button>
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
        unusedRefs ||
        !library ||
        !choices.length ||
        busy ||
        choices.some((c) => c.permission === 'write' || !selection(c).available)
      "
      @click="review = true"
    >
      실행 방식과 요청 설정
    </button>
    <RunSetup
      v-if="review"
      :stage="stage"
      :choices="choices"
      :proposal="origin"
      :refs="refs"
      @back="review = false"
      @started="started"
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
