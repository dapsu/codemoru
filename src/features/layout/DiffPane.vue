<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { busy } from '../../renderer/workspace'
import { request } from '../../renderer/studio'
import type { DiffView } from '../../shared/contracts'
const linked = ref(true)
const baseRefs = ref<string[]>([])
const baseRef = ref('')
const view = shallowRef<DiffView>()
const failed = ref(false)
async function load(file?: string) {
  if (!baseRef.value) return
  const diff = (await request({ kind: 'diff', baseRef: baseRef.value, file }))?.diff
  failed.value = !diff
  if (diff) view.value = diff
}
// 처음 읽기가 거절되면(다른 요청과 겹친 경우 등) 기준이 비어 있다. 다시 읽기가 처음부터 다시 시작한다
async function start() {
  const review = (await request({ kind: 'review' }))?.review
  failed.value = !review
  if (!review) return
  linked.value = review.linked
  baseRefs.value = review.baseRefs
  baseRef.value = review.reviews[0]?.baseRef || review.suggestedBase || review.baseRefs[0] || ''
  await load()
}
void start()
</script>
<template>
  <section class="diff">
    <header>
      <h2>Diff</h2>
      <select v-if="baseRefs.length" v-model="baseRef" aria-label="비교 기준" @change="load()">
        <option v-for="name in baseRefs" :key="name" :value="name">{{ name }}</option>
      </select>
      <button class="outline" :disabled="busy" @click="baseRef ? load(view?.file) : start()">다시 읽기</button>
    </header>
    <p v-if="failed" class="error" role="alert">변경을 읽지 못했습니다. 잠시 뒤 다시 읽기를 눌러 주세요.</p>
    <p v-if="!linked" class="empty">워크트리가 연결되지 않아 변경을 읽을 수 없습니다.</p>
    <template v-else-if="view">
      <small
        >기준 {{ view.baseRef }} {{ view.base.slice(0, 7) }} → HEAD {{ view.head.slice(0, 7) }} · 읽기 전용</small
      >
      <div class="files">
        <button
          v-for="f in view.files"
          :key="f"
          :class="{ selected: f === view.file }"
          @click="load(f)"
        >
          {{ f }}
        </button>
        <p v-if="!view.files.length" class="empty">기준과 다른 추적 파일이 없습니다.</p>
        <small v-for="s in view.skipped" :key="s.path">{{ s.path }} · {{ s.reason }}</small>
      </div>
      <pre v-if="view.patch">{{ view.patch }}</pre>
      <small v-if="view.truncated">변경이 길어 앞부분만 표시했습니다.</small>
    </template>
  </section>
</template>
<style scoped>
.diff {
  display: grid;
  gap: 10px;
  align-content: start;
}
.files {
  display: grid;
  gap: 2px;
}
.files button {
  justify-content: flex-start;
  text-align: left;
  overflow-wrap: anywhere;
}
.files .selected {
  color: var(--purple);
  font-weight: 600;
}
pre {
  margin: 0;
  padding: 12px;
  overflow: auto;
  font-size: 12px;
  line-height: 1.5;
  background: #f7f7fc;
  border-radius: 10px;
}
</style>
