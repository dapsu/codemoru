<script setup lang="ts">
import { computed, ref } from 'vue'
import { space } from '../../renderer/workspace'
import { studio } from '../../renderer/studio'
import { artifactKinds } from '../../shared/contracts'
import Editor from '../artifacts/Editor.vue'
const props = defineProps<{ docId: string }>()
const history = computed(() => studio.value?.versions.filter((v) => v.docId === props.docId) ?? [])
const picked = ref('')
const current = computed(() => history.value.find((v) => v.id === picked.value) ?? history.value[0])
const editing = ref(false)
</script>
<template>
  <section v-if="current" class="doc-pane">
    <header>
      <h2>{{ current.title }}</h2>
      <select :value="current.id" aria-label="문서 버전" @change="picked = ($event.target as HTMLSelectElement).value">
        <option v-for="v in history" :key="v.id" :value="v.id">
          v{{ v.number }}{{ v.approved ? ' · 승인됨' : '' }}
        </option>
      </select>
      <button v-if="!space?.archived" class="outline" @click="editing = true">편집</button>
    </header>
    <small
      >{{ artifactKinds[current.kind] }}{{ current.basis ? ' · ' + current.basis : '' }}{{
        current.stale ? ' · 갱신 필요' : ''
      }}</small
    >
    <pre>{{ current.body }}</pre>
    <Editor v-if="editing" :version="history[0]" @close="editing = false" />
  </section>
  <p v-else class="empty">문서를 불러오는 중입니다.</p>
</template>
<style scoped>
.doc-pane {
  display: grid;
  gap: 10px;
  align-content: start;
}
pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  line-height: 1.7;
}
</style>
