<script setup lang="ts">
import { computed } from 'vue'
import { Archive, ArchiveRestore, Unlink, Trash2, GitBranch } from '@lucide/vue'
import { api, run, space, state } from '../../renderer/workspace'
const tree = computed(() => state.value?.worktrees.find((t) => t.id === space.value?.worktreeId))
</script>
<template>
  <section v-if="space" class="actions">
    <button @click="run(api.archive({ spaceId: space.id, archived: !space.archived }))">
      <component :is="space.archived ? ArchiveRestore : Archive" />{{
        space.archived ? '보관 해제' : '스페이스 보관'
      }}
    </button>
    <template v-if="!space.archived && state?.mode === 'live'">
      <button v-if="space.worktreeId" @click="run(api.detach({ spaceId: space.id }))">
        <Unlink />연결 해제
      </button>
      <button
        v-if="space.connection === 'connected' && space.worktreeId && tree?.managed && !tree.primary"
        class="danger"
        @click="run(api.removeWorktree({ spaceId: space.id, worktreeId: space.worktreeId }))"
      >
        <Trash2 />워크트리 제거…
      </button>
      <button
        v-if="space.removedHead && space.branch"
        class="danger"
        @click="run(api.deleteBranch({ spaceId: space.id, branch: space.branch }))"
      >
        <GitBranch />브랜치 삭제…
      </button>
    </template>
    <small>보관하거나 연결을 해제해도 파일과 작업 기록은 유지됩니다.</small>
  </section>
</template>
<style scoped>
.actions {
  border-top: 1px solid var(--line);
  margin-top: 20px;
  padding-top: 10px;
}
.actions button {
  font-size: 13px;
  margin: 3px 0;
}
.danger {
  color: #b34149;
}
.actions small {
  display: block;
  margin: 12px 0;
}
</style>
