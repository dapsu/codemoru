<script setup lang="ts">
import { ref, computed, shallowRef } from 'vue'
import { ArrowRightLeft, Plus, Trash2 } from '@lucide/vue'
import { act, chat, current, chatError, labels } from './chat'
import type { Provider, Session } from '../../shared/contracts'
import { space } from '../../renderer/workspace'
import Modal from '../../renderer/Modal.vue'
import HandoffDialog from './HandoffDialog.vue'
defineProps<{ busy: boolean }>()
const deleting = shallowRef<Session>()
const children = computed(
  () => chat.value?.sessions.filter((s) => s.parentId === deleting.value?.id).length ?? 0
)
const creating = ref(false)
const provider = ref<Provider>('codex')
const role = ref<Session['role']>('free')
const parentId = ref('')
const title = ref('')
const roles = { lead: '대표', child: '개별', free: '자유' }
const leads = computed(() => chat.value?.sessions.filter((s) => s.role === 'lead') ?? [])
const pending = ref(false)
const source = shallowRef<Session>()
function confirmDelete() {
  chatError.value = ''
  deleting.value = current.value
}
async function remove() {
  if (!deleting.value || pending.value || current.value?.id !== deleting.value.id) return
  const { id, turnId } = deleting.value
  pending.value = true
  if (await act({ kind: 'deleteSession', id, turnId })) deleting.value = undefined
  pending.value = false
}
function openNew() {
  role.value = 'free'
  title.value = ''
  chatError.value = ''
  parentId.value = leads.value[0]?.id ?? ''
  provider.value = current.value?.provider ?? 'codex'
  creating.value = true
}
async function create() {
  if (pending.value) return
  pending.value = true
  const sessions = chat.value?.sessions ?? []
  let index = sessions.length + 1
  while (sessions.some((s) => s.title === '대화 ' + index)) index++
  const name = title.value.trim() || '대화 ' + index
  if (
    await act({
      kind: 'create',
      provider: provider.value,
      title: name,
      role: role.value,
      parentId: role.value === 'child' ? parentId.value : null
    })
  )
    creating.value = false
  pending.value = false
}
function openTransfer() {
  chatError.value = ''
  source.value = current.value
}
</script>
<template>
  <div class="row">
    <select
      v-if="current"
      aria-label="세션 선택"
      :value="current.id"
      @change="act({ kind: 'select', id: ($event.target as HTMLSelectElement).value })"
    >
      <option v-for="s in chat?.sessions" :key="s.id" :value="s.id">
        {{ roles[s.role] }} · {{ s.title }} · {{ s.provider === 'codex' ? 'Codex' : 'Claude' }} ·
        {{ labels[s.status] }}
      </option>
    </select>
    <button class="outline" :disabled="!!space?.archived" @click="openNew"><Plus />새 세션</button>
  </div>
  <div class="row context" v-if="current">
    <span
      >{{ current.provider === 'codex' ? 'Codex' : 'Claude' }} · {{ roles[current.role]
      }}{{ current.parentId ? ' / ' + leads.find((s) => s.id === current?.parentId)?.title : '' }}</span
    >
    <button
      title="다른 제공사로 이어가기"
      class="transfer"
      :disabled="!!space?.archived"
      @click="openTransfer"
    >
      <ArrowRightLeft />제공사 변경
    </button>
    <button
      class="remove"
      aria-label="세션 삭제"
      :title="
        busy ? '세션을 먼저 중단하세요' : space?.archived ? '보관 해제 후 삭제할 수 있습니다' : '세션 삭제'
      "
      :disabled="busy || pending || !!space?.archived"
      @click="confirmDelete"
    >
      <Trash2 />
    </button>
  </div>
  <Modal v-if="deleting" title="세션을 삭제할까요?" @close="deleting = undefined">
    <p class="session-name">
      {{ deleting.title }} · {{ deleting.provider === 'codex' ? 'Codex' : 'Claude' }}
    </p>
    <p>CodeMoru에 저장된 이 세션의 대화와 초안이 삭제됩니다. 삭제 후에는 복구할 수 없습니다.</p>
    <p v-if="children">연결된 개별 세션 {{ children }}개는 자유 세션으로 남습니다.</p>
    <p>제공사 기록과 워크트리 파일은 그대로 유지됩니다.</p>
    <p v-if="chatError" class="error" role="alert">{{ chatError }}</p>
    <div class="row actions">
      <button class="outline" :disabled="pending" autofocus @click="deleting = undefined">취소</button>
      <button class="danger" :disabled="pending || busy || current?.id !== deleting.id" @click="remove">
        삭제
      </button>
    </div>
  </Modal>
  <Modal v-if="creating" title="새 세션" @close="creating = false">
    <form @submit.prevent="create">
      <label
        >AI 제공사<select v-model="provider">
          <option value="codex">Codex</option>
          <option value="claude">Claude</option>
        </select></label
      >
      <label
        >세션 유형<select v-model="role">
          <option value="free">자유 대화</option>
          <option value="lead">대표 세션</option>
          <option value="child" :disabled="!leads.length">개별 세션</option>
        </select></label
      >
      <label v-if="role === 'child'"
        >연결할 대표 세션<select v-model="parentId" required>
          <option v-for="s in leads" :key="s.id" :value="s.id">{{ s.title }}</option>
        </select></label
      >
      <label>세션 이름<input v-model="title" maxlength="90" placeholder="선택 사항" /></label>
      <small>세션만 만듭니다. 직접 메시지를 보낼 때 대화가 시작됩니다.</small>
      <button class="primary" :disabled="pending">세션 만들기</button>
      <p class="error" v-if="chatError">{{ chatError }}</p>
    </form>
  </Modal>
  <HandoffDialog v-if="source" :source="source" @close="source = undefined" />
</template>
<style scoped>
select {
  min-width: 0;
}
.row button {
  white-space: nowrap;
  flex: none;
}
.context {
  justify-content: space-between;
  font-size: 13px;
  color: var(--muted);
}
.context span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.context button {
  color: var(--purple);
  font-size: 12px;
  padding: 4px;
}
.context .transfer {
  margin-left: auto;
}
.context .remove {
  color: var(--muted);
}
.context .remove:hover:not(:disabled) {
  background: #fff0ef;
  color: #b33131;
}
.session-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
p {
  margin-top: 12px;
}
.actions {
  justify-content: flex-end;
  margin-top: 20px;
}
.actions button {
  padding: 8px 18px;
}
.danger {
  color: white;
  background: #bc3333;
}
.danger:hover {
  background: #9c2525;
}
</style>
