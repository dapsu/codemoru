<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import {
  Layers,
  Plus,
  Search,
  Folder,
  FolderPlus,
  ChevronDown,
  CircleDashed,
  CircleDot,
  ArrowLeftRight,
  PanelLeft,
  Archive
} from '@lucide/vue'
import AgentPicker from '../agents/AgentPicker.vue'
import { space, state, project, run, api, busy } from '../../renderer/workspace'
import { chat } from '../sessions/chat'
import Modal from '../../renderer/Modal.vue'
defineEmits<{ newSpace: []; hide: [] }>()
const folded = ref<Record<string, boolean>>({})
const picking = ref(false)
const creating = ref(false)
const query = ref('')
const search = ref<HTMLInputElement>()
const name = ref('')
const integrationRef = ref('')
const sections = computed(() =>
  [...state.value!.groups, { id: '', name: '그룹 없음' }].map((g) => ({
    ...g,
    items: state.value!.spaces.filter(
      (s) =>
        !s.archived &&
        (s.groupId ?? '') === g.id &&
        s.topic.toLowerCase().includes(query.value.trim().toLowerCase())
    )
  }))
)
function shortcut(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'k' && !document.querySelector('dialog[open]')) {
    e.preventDefault()
    search.value?.select()
  }
}
onMounted(() => document.addEventListener('keydown', shortcut))
onUnmounted(() => document.removeEventListener('keydown', shortcut))
async function saveGroup() {
  if (
    await run(
      api.createGroup({
        projectId: project.value!.id,
        name: name.value,
        integrationRef: integrationRef.value
      })
    )
  ) {
    creating.value = false
    name.value = integrationRef.value = ''
  }
}
</script>
<template>
  <aside v-if="state">
    <header class="brand">
      <Layers :size="26" color="#6155de" />CodeMoru<button title="사이드바 닫기" @click="$emit('hide')">
        <PanelLeft />
      </button>
    </header>
    <div class="row">
      <select
        v-if="project"
        aria-label="프로젝트"
        :value="project.id"
        @change="run(api.select({ projectId: ($event.target as HTMLSelectElement).value }))"
      >
        <option v-for="p in state.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <button
        v-if="state.mode === 'live'"
        class="outline"
        title="저장소 등록"
        @click="run(api.registerProject({}))"
      >
        <FolderPlus /><span v-if="!project">저장소 등록</span>
      </button>
    </div>
    <button v-if="project" class="primary" @click="$emit('newSpace')"><Plus />새 스페이스</button>
    <label class="row search"
      ><Search /><input
        ref="search"
        v-model="query"
        type="search"
        placeholder="검색"
        aria-label="스페이스 검색"
      /><kbd>⌘ K</kbd></label
    >
    <header class="caption">
      SPACES<button v-if="project" title="그룹 추가" @click="creating = true"><Plus /></button>
    </header>
    <nav>
      <section v-for="g in sections" v-show="!query || g.items.length" :key="g.id">
        <button
          class="folder"
          :aria-expanded="!!query || !folded[g.id]"
          @click="folded[g.id] = !folded[g.id]"
        >
          <ChevronDown :size="14" :class="{ folded: folded[g.id] && !query }" /><Folder /><span>{{
            g.name
          }}</span>
        </button>
        <template v-if="query || !folded[g.id]">
          <button
            v-for="s in g.items"
            :key="s.id"
            class="entry"
            :class="{ active: s.id === state.spaceId }"
            @click="run(api.select({ projectId: project!.id, spaceId: s.id }))"
          >
            <component :is="s.stage ? CircleDot : CircleDashed" :class="s.stage ?? ''" :size="15" /><span>{{
              s.topic
            }}</span
            ><small v-if="chat?.activeSpaces?.includes(s.id)" class="tag">진행 중</small
            ><small v-if="chat?.waiting[s.id]" class="tag">대기 {{ chat.waiting[s.id] }}</small>
          </button>
        </template>
      </section>
      <small v-if="query && !sections.some((g) => g.items.length)">검색 결과가 없습니다.</small>
      <section v-if="state.spaces.some((s) => s.archived)">
        <button class="folder" @click="folded.archive = !folded.archive"><Archive />보관함</button>
        <template v-if="!folded.archive">
          <button
            v-for="s in state.spaces.filter((s) => s.archived && s.topic.includes(query))"
            :key="s.id"
            class="entry"
            :class="{ active: s.id === state.spaceId }"
            @click="run(api.select({ projectId: project!.id, spaceId: s.id }))"
          >
            <span>{{ s.topic }}</span
            ><small v-if="chat?.waiting[s.id]" class="tag">대기 {{ chat.waiting[s.id] }}</small>
          </button>
        </template>
      </section>
    </nav>
    <AgentPicker v-if="picking && space" :key="space.id" @close="picking = false" />
    <button v-if="space && !space.archived" title="역할 및 스킬 기본 설정" @click="picking = true">
      <Layers />에이전트 라이브러리
    </button>
    <footer>
      <small>{{ state.mode === 'demo' ? '데모 · 예시 데이터' : '실사용 · 로컬 데이터' }}</small>
      <button @click="run(api.switchMode({ mode: state.mode === 'demo' ? 'live' : 'demo' }))">
        <ArrowLeftRight />{{ state.mode === 'demo' ? '실사용으로 전환' : '데모로 전환' }}
      </button>
    </footer>
    <Modal v-if="creating" title="그룹 추가" @close="creating = false">
      <form @submit.prevent="saveGroup">
        <label>그룹 이름<input v-model="name" required autofocus maxlength="100" /></label>
        <label>통합 브랜치 (선택)<input v-model="integrationRef" placeholder="feat/music-library" /></label>
        <button class="primary" :disabled="busy || !name.trim()">그룹 만들기</button>
      </form>
    </Modal>
  </aside>
</template>
<style scoped>
aside {
  display: flex;
  flex-direction: column;
  width: 244px;
  flex: none;
  background: #f7f8fb;
  border-right: 1px solid var(--line);
  padding: 0 13px 14px;
}
.brand {
  height: 68px;
  font-weight: 730;
  font-size: 20px;
  letter-spacing: -0.8px;
  padding: 0 8px;
}
.row > select {
  font-weight: 600;
  min-width: 0;
}
.primary {
  margin: 16px 0 6px;
}
.search {
  padding: 0 10px;
  color: var(--muted);
}
.search input {
  background: transparent;
  padding-left: 0;
  border: 0;
}
kbd {
  white-space: nowrap;
  font: 12px inherit;
}
.caption {
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 1px;
  margin: 15px 0 5px 10px;
  color: var(--muted);
}
nav {
  flex: 1;
  overflow: auto;
}
nav button {
  width: 100%;
  justify-content: flex-start;
  color: #52596c;
}
nav span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.folder {
  font-weight: 600;
}
.entry {
  padding-left: 31px;
  font-size: 13px;
}
.folded {
  transform: rotate(-90deg);
}
footer {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
footer small {
  padding: 0 10px;
}
</style>
