<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { space, state, busy } from '../../renderer/workspace'
import { documents, request } from '../../renderer/studio'
import Modal from '../../renderer/Modal.vue'
import type { MarkdownInfo, SyncAction } from '../../shared/contracts'
const emit = defineEmits<{ close: [] }>()
const docId = ref(''),
  name = ref(''),
  merged = ref('')
const info = shallowRef<MarkdownInfo>()
const p = computed(() => info.value?.preview)
const folder = ref('.docs')
const connected = computed(() => space.value?.connection === 'connected')
const labels = {
  same: '동일한 내용',
  missing: '파일 없음',
  import: '파일 변경',
  export: '앱 변경',
  conflict: '양쪽 변경 · 자동 덮어쓰기 중지'
}
function clearPreview() {
  if (info.value) info.value = { ...info.value, preview: undefined }
  merged.value = ''
}
function reset() {
  name.value = info.value?.links[docId.value] ?? ''
  if (info.value) info.value = { ...info.value, preview: undefined }
}
async function load(change = false, preview = false) {
  const data = await request({
    kind: 'markdown',
    folder: change ? folder.value : undefined,
    name: preview ? name.value : undefined,
    docId: docId.value || undefined
  })
  if (data?.markdown) {
    info.value = data.markdown
    folder.value = info.value.folder
    if (!preview) reset()
    else merged.value = p.value?.app ?? ''
  } else info.value = undefined
}
async function apply(action: SyncAction) {
  if (p.value && (await request({ kind: 'sync', preview: p.value, action, merged: merged.value })))
    emit('close')
}
async function importFile() {
  if ((await request({ kind: 'importFile' }))?.saved) emit('close')
}
if (connected.value) void load()
</script>
<template>
  <Modal class="wide" title="Markdown 연결" @close="emit('close')">
    <button class="outline" @click="importFile">파일만 가져오기</button>
    <small>로컬 파일과 연결하지 않고 새 문서로 보관합니다.</small>
    <template v-if="connected">
      <form @submit.prevent="load(false, true)">
        <label
          >프로젝트 허용 폴더<select v-model="folder" @change="load(true)">
            <option>.docs</option>
            <option>docs</option>
          </select></label
        >
        <small>{{ state?.worktrees.find((t) => t.id === space?.worktreeId)?.path }}/{{ folder }}/</small>
        <template v-if="info">
          <label
            >앱 문서<select v-model="docId" @change="reset">
              <option value="">새 문서로 가져오기</option>
              <option v-for="d in documents" :value="d.docId" :key="d.id">
                {{ d.title }} · v{{ d.number }} {{ info.links[d.docId] }}
              </option>
            </select></label
          >
          <label
            >파일명<input
              v-model="name"
              required
              list="files"
              placeholder="기존 파일명 또는 새 문서.md"
              @input="clearPreview"
          /></label>
          <datalist id="files">
            <option v-for="file in info.names" :key="file">{{ file }}</option>
          </datalist>
          <button class="outline">변경분 확인</button>
        </template>
      </form>
      <section v-if="p && name === p.name && info?.folder === folder">
        <h3>{{ p.name }} · {{ labels[p.state] }}</h3>
        <div class="row">
          <label>앱<textarea :value="p.app" readonly rows="6" /></label
          ><label>파일<textarea :value="p.disk ?? '파일 없음'" readonly rows="6" /></label>
        </div>
        <label v-if="p.state === 'conflict' && docId"
          >병합할 최종 본문<textarea v-model="merged" rows="5" />
        </label>
        <div class="row">
          <button
            v-if="p.disk !== null && (!docId || p.state === 'import')"
            class="primary"
            :disabled="busy"
            @click="apply('import')"
          >
            앱으로 가져오기
          </button>
          <button
            v-if="docId && (p.state === 'export' || (p.state === 'missing' && !p.linked))"
            class="primary"
            @click="apply('export')"
          >
            파일에 저장
          </button>
          <button v-if="docId && p.state === 'same'" class="primary" @click="apply('link')">
            연결 기준 저장
          </button>
          <button
            v-if="docId && p.state === 'conflict'"
            class="primary"
            :disabled="!merged.trim()"
            @click="apply('merge')"
          >
            양쪽에 병합 저장
          </button>
          <button v-if="docId" class="outline" @click="apply('copy')">사본 저장 · {{ p.copyName }}</button>
        </div>
      </section>
    </template>
    <p v-else>파일과 연결하려면 먼저 워크트리를 연결하세요.</p>
  </Modal>
</template>
<style scoped>
.row label {
  flex: 1;
  min-width: 0;
}
small {
  overflow-wrap: anywhere;
}
</style>
