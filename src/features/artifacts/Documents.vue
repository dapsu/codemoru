<script setup lang="ts">
import { ref } from 'vue'
import { FileText, Plus } from '@lucide/vue'
import SyncDialog from './SyncDialog.vue'
import { space, state } from '../../renderer/workspace'
import { documents } from '../../renderer/studio'
import { artifactKinds, type Version } from '../../shared/contracts'
import Editor from './Editor.vue'
const syncing = ref(false)
const editing = ref<Version | 'new'>()
</script>
<template>
  <header>
    <h2>산출물</h2>
    <small>{{ documents.length }}개</small>
    <button v-if="state?.mode === 'live' && !space?.archived" @click="syncing = true">Markdown 연결</button>
    <button v-if="!space?.archived" @click="editing = 'new'"><Plus />문서 추가</button>
  </header>
  <section class="card">
    <button v-for="v in documents" :key="v.id" class="doc" @click="editing = v">
      <FileText /><strong>{{ v.title }}</strong
      ><small>{{ artifactKinds[v.kind] }} · v{{ v.number }}</small>
      <span v-if="v.approved" class="tag">승인됨</span><span v-if="v.stale" class="tag">갱신 필요</span>
    </button>
    <p v-if="!documents.length" class="empty">결정 사항과 AI 답변, 검사 결과를 버전별로 보관하세요.</p>
  </section>
  <SyncDialog v-if="syncing" @close="syncing = false" /><Editor
    v-if="editing"
    :version="editing === 'new' ? undefined : editing"
    @close="editing = undefined"
  />
</template>
<style scoped>
header {
  margin: 22px 0 12px;
}
.doc {
  width: 100%;
  padding: 14px;
  text-align: left;
}
.doc strong {
  flex: 1;
}
.doc + .doc {
  border-top: 1px solid var(--line);
}
</style>
