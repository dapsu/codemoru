<script setup lang="ts">
import { computed, ref } from 'vue'
import Modal from '../../renderer/Modal.vue'
import { busy, space } from '../../renderer/workspace'
import { request, studio } from '../../renderer/studio'
import { artifactKinds, type ArtifactInput, type Version } from '../../shared/contracts'
const props = defineProps<{ version?: Version; response?: string }>()
const emit = defineEmits<{ close: [] }>()
const selected = ref(props.version?.id)
const history = computed(() => studio.value?.versions.filter((v) => v.docId === props.version?.docId) ?? [])
const current = computed(() => history.value.find((v) => v.id === selected.value))
const input = ref<ArtifactInput>({
  title: props.version?.title ?? '',
  body: props.version?.body ?? props.response ?? '',
  kind: props.version?.kind ?? 'proposal',
  basis: props.version?.basis ?? '',
  refs: [...(props.version?.refs ?? [])]
})
const edited = computed(
  () =>
    !!props.version &&
    Object.entries(input.value).some(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(props.version![key as keyof ArtifactInput])
    )
)
const older = computed(() => selected.value !== history.value[0]?.id)
const sources = computed(() => studio.value?.versions.filter((v) => v.docId !== props.version?.docId))
async function save() {
  if (await request({ kind: 'save', input: input.value, previous: props.version?.id })) emit('close')
}
async function restore() {
  if (current.value && (await request({ kind: 'restore', id: current.value.id }))) emit('close')
}
</script>
<template>
  <Modal class="wide" :title="version ? '산출물 편집' : '문서 추가'" @close="emit('close')">
    <div v-if="current" class="row">
      <select v-model="selected" aria-label="버전 비교">
        <option v-for="v in history" :value="v.id" :key="v.id">
          v{{ v.number }} · {{ v.title }} {{ v.approved ? '· 승인됨' : '' }}
        </option>
      </select>
      <button
        v-if="!current.approved && !space?.archived"
        class="outline"
        :disabled="busy || (!older && edited)"
        :title="!older && edited ? '변경 사항을 저장한 다음 승인하세요.' : undefined"
        @click="request({ kind: 'approve', id: current.id })"
      >
        버전 승인
      </button>
      <button v-if="older && !space?.archived" class="outline" @click="restore">새 버전으로 복원</button>
    </div>
    <small v-if="edited && current && !older">변경 사항을 새 버전으로 저장한 후 승인할 수 있습니다.</small>
    <form @submit.prevent="save">
      <div class="row">
        <label
          >문서명<input v-model="input.title" maxlength="200" required :disabled="!!space?.archived"
        /></label>
        <label
          >기록 유형<select v-model="input.kind" :disabled="!!space?.archived">
            <option v-for="(name, k) in artifactKinds" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
      </div>
      <label v-if="input.kind === 'check'"
        >검사 기준<input v-model="input.basis" placeholder="커밋과 작업 상태" required
      /></label>
      <div class="row">
        <label v-if="older && current"
          >v{{ current.number }} · {{ artifactKinds[current.kind] }} {{ current.basis
          }}<textarea :value="current.body" readonly rows="9" />
        </label>
        <label
          >{{ version ? '최신 본문' : '본문'
          }}<textarea v-model="input.body" rows="9" maxlength="1000000" :readonly="!!space?.archived" />
        </label>
      </div>
      <details v-if="sources?.length">
        <summary>참조 버전 선택 · {{ input.refs.length }}</summary>
        <label v-for="v in sources" :key="v.id"
          ><input v-model="input.refs" type="checkbox" :value="v.id" style="width: auto" /> {{ v.topic }} /
          {{ v.title }} · v{{ v.number }} {{ v.approved ? '· 승인됨' : '' }}</label
        >
      </details>
      <div v-if="current" class="row files">
        <small>v{{ current.number }} 첨부</small>
        <button
          v-for="f in current.files"
          :key="f.id"
          type="button"
          @click="request({ kind: 'openAttachment', id: f.id })"
        >
          {{ f.name }}
        </button>
        <button
          v-if="!space?.archived && !current.approved"
          type="button"
          @click="request({ kind: 'attach', id: current.id })"
        >
          + 원본 첨부
        </button>
      </div>
      <button v-if="!space?.archived" class="primary" :disabled="busy || !input.title.trim()">
        {{ version ? '새 버전 저장' : '문서 저장' }}
      </button>
    </form></Modal
  >
</template>
<style scoped>
.row label {
  flex: 1;
  min-width: 0;
}
button {
  white-space: nowrap;
}
.files {
  flex-wrap: wrap;
  margin-top: 12px;
}
</style>
