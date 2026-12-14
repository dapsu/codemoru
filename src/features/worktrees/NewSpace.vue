<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { SpaceInput } from '../../shared/contracts'
import { api, busy, group, project, run, state } from '../../renderer/workspace'
import Modal from '../../renderer/Modal.vue'
const emit = defineEmits<{ close: [] }>()
const props = defineProps<{ reconnect?: string }>()
const data = state.value!
const topic = ref('')
const groupId = ref(group.value?.id ?? '')
const selected = computed(() => data.groups.find((g) => g.id === groupId.value))
const options = [...data.refs.local, ...data.refs.remote]
const enabled = data.mode === 'live' && !data.offline
const mode = ref<SpaceInput['mode']>(props.reconnect ? 'attach' : enabled && options.length ? 'new' : 'none')
const path = ref(data.worktrees[0]?.path || '')
const base = ref('')
const branch = ref(data.refs.prefix)
watch(
  groupId,
  () => {
    const integration = selected.value?.integrationRef
    base.value = (integration && options.includes(integration) ? integration : project.value?.prTarget) || ''
    if (!options.includes(base.value)) base.value = options[0] ?? ''
  },
  { immediate: true }
)
watch(mode, () => {
  branch.value = mode.value === 'new' ? data.refs.prefix : (data.refs.local[0] ?? '')
})
const occupied = computed(() => data.worktrees.find((t) => t.branch === branch.value))
function useExisting() {
  path.value = occupied.value!.path
  mode.value = 'attach'
}
async function submit() {
  if (busy.value) return
  if (props.reconnect) {
    if (await run(api.attach({ spaceId: props.reconnect, path: path.value }))) emit('close')
    return
  }
  const common = { projectId: project.value!.id, groupId: groupId.value || undefined, topic: topic.value }
  const input: SpaceInput =
    mode.value === 'new'
      ? { ...common, mode: 'new', base: base.value, branch: branch.value }
      : mode.value === 'existing'
        ? { ...common, mode: 'existing', branch: branch.value }
        : mode.value === 'attach'
          ? { ...common, mode: 'attach', path: path.value }
          : { ...common, mode: 'none' }
  if (await run(api.createSpace({ input }))) emit('close')
}
</script>
<template>
  <Modal :title="reconnect ? '워크트리 연결' : '새 스페이스'" @close="emit('close')">
    <form @submit.prevent="submit">
      <template v-if="!reconnect">
        <label
          >업무 주제<input
            v-model="topic"
            required
            autofocus
            maxlength="200"
            placeholder="예시 · 트랙 필터 개선"
        /></label>
        <label
          >그룹<select v-model="groupId">
            <option value="">그룹 없음</option>
            <option v-for="g in data.groups" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select></label
        >
        <small
          >그룹 통합 {{ selected?.integrationRef || '미지정' }}　·　기본 PR 대상
          {{ project?.prTarget || '미확인' }}</small
        >
        <label
          >작업 환경<select v-model="mode">
            <option value="new" :disabled="!enabled || !options.length">새 브랜치와 워크트리 생성</option>
            <option value="existing" :disabled="!enabled || !data.refs.local.length">
              기존 브랜치에서 생성
            </option>
            <option value="attach" :disabled="!data.worktrees.length">기존 워크트리 연결</option>
            <option value="none">워크트리 없이 시작</option>
          </select></label
        >
      </template>
      <template v-if="mode === 'new'">
        <label
          >기준 브랜치<select v-model="base" required>
            <option v-for="refName in options" :key="refName">{{ refName }}</option>
          </select></label
        >
        <label>새 브랜치<input v-model="branch" required maxlength="200" spellcheck="false" /></label>
        <small>로컬에 저장된 브랜치와 머지 이력을 참고합니다. 기준과 이름을 확인하세요.</small>
      </template>
      <label v-if="mode === 'existing'"
        >기존 브랜치<select v-model="branch" required>
          <option v-for="name in data.refs.local" :key="name">{{ name }}</option>
        </select></label
      >
      <template v-if="mode === 'attach'">
        <label
          >워크트리 경로<select v-model="path" required>
            <option v-for="t in data.worktrees" :key="t.path" :value="t.path">
              {{ t.branch || 'Detached HEAD' }} · {{ t.path }}
            </option>
          </select></label
        >
        <small>{{ path }}</small>
      </template>
      <small v-if="mode === 'none'">{{
        data.mode === 'demo'
          ? '데모에서는 실제 Git 작업을 실행하지 않습니다.'
          : '나중에 연결할 수 있습니다. 연결 전까지 저장소 수정은 차단됩니다.'
      }}</small>
      <template v-if="occupied && (mode === 'existing' || mode === 'new')">
        <p class="error">사용 중인 브랜치입니다.</p>
        <button type="button" class="outline" @click="useExisting">기존 워크트리 연결로 변경</button>
      </template>
      <button v-else class="primary" :disabled="busy || (!reconnect && !topic.trim())">
        {{ reconnect ? '연결하기' : '스페이스 만들기' }}
      </button>
    </form>
  </Modal>
</template>
