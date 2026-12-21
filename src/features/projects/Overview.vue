<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  GitBranch,
  LayoutDashboard,
  ScanSearch,
  PanelsTopLeft,
  CodeXml,
  ClipboardCheck,
  Plus,
  Circle,
  CircleCheckBig
} from '@lucide/vue'
import { stages, type Stage } from '../../shared/contracts'
import { state, space, run, api, busy } from '../../renderer/workspace'
import RunTree from '../runs/RunTree.vue'
import AgentPicker from '../agents/AgentPicker.vue'
import Documents from '../artifacts/Documents.vue'
import Requirements from '../analysis/Requirements.vue'
import DesignView from '../design/DesignView.vue'
import TaskBoard from '../implementation/TaskBoard.vue'
import ReviewView from '../review/ReviewView.vue'
import CompareView from '../preview/CompareView.vue'
import Modal from '../../renderer/Modal.vue'
defineEmits<{ session: [] }>()
const tab = ref<Stage>()
const icons = { analysis: ScanSearch, design: PanelsTopLeft, implementation: CodeXml, review: ClipboardCheck }
const tasks = computed(() => state.value!.tasks.filter((t) => !tab.value || t.stage === tab.value))
const complete = computed(() => tasks.value.filter((t) => t.done).length)
const picking = ref(false)
const adding = ref(false)
const title = ref('')
const stage = ref<Stage>('analysis')
function openTaskDialog() {
  stage.value = tab.value || space.value?.stage || 'analysis'
  adding.value = true
}

async function save() {
  if (await run(api.addTask({ spaceId: space.value!.id, title: title.value, stage: stage.value }))) {
    adding.value = false
    title.value = ''
  }
}
</script>
<template>
  <article v-if="space">
    <section class="hero">
      <span class="tag" :class="space.stage ?? ''"
        >●　{{ space.archived ? '보관됨' : space.stage ? stages[space.stage] + ' 중' : '대기' }}</span
      >
      <h1>{{ space.topic }}</h1>
      <small class="row"><GitBranch :size="15" />{{ space.branch || '워크트리 없음' }}</small>
      <div class="art" aria-hidden="true">
        <i></i><i></i><i><LayoutDashboard :size="33" /></i>
      </div>
    </section>
    <nav>
      <button :class="{ selected: !tab }" @click="tab = undefined"><LayoutDashboard />개요</button>
      <button v-for="(name, key) in stages" :key="key" :class="{ selected: tab === key }" @click="tab = key">
        <component :is="icons[key]" />{{ name }}
      </button>
    </nav>
    <header>
      <h2>작업 목록</h2>
      <small>{{ complete }} / {{ tasks.length }}</small>
      <button v-if="!space.archived" class="outline" @click="picking = true">에이전트 구성</button>
      <progress :value="complete" :max="tasks.length || 1" />
      <button v-if="!space.archived" title="작업 추가" @click="openTaskDialog">
        <Plus />
      </button>
    </header>
    <section class="card">
      <button
        v-for="t in tasks"
        :key="t.id"
        class="task"
        :disabled="!!space.archived"
        :aria-pressed="t.done"
        @click="run(api.toggleTask({ id: t.id }))"
      >
        <CircleCheckBig v-if="t.done" color="#21a578" /><Circle v-else color="#b6bccb" />
        <span :class="{ done: t.done }">{{ t.title }}</span>
        <span class="tag" :class="t.stage">{{ stages[t.stage] }}</span>
      </button>
      <p v-if="!tasks.length" class="empty">등록된 작업이 없습니다.</p>
    </section>
    <AgentPicker v-if="picking" :initial="tab" @close="picking = false" />
    <Requirements v-if="tab === 'analysis'" />
    <DesignView v-if="tab === 'design'" />
    <CompareView v-if="tab === 'design'" />
    <TaskBoard v-if="tab === 'implementation'" />
    <ReviewView v-if="tab === 'review'" />
    <RunTree @session="$emit('session')" />
    <Documents />
    <Modal v-if="adding" title="작업 추가" @close="adding = false">
      <form @submit.prevent="save">
        <label>작업명<input v-model="title" required autofocus maxlength="200" /></label>
        <label
          >단계<select v-model="stage">
            <option v-for="(name, k) in stages" :key="k" :value="k">{{ name }}</option>
          </select></label
        >
        <button class="primary" :disabled="busy || !title.trim()">작업 추가</button>
      </form>
    </Modal>
  </article>
</template>
<style scoped>
.hero {
  border: 1px solid #e3e1fa;
  border-radius: 14px;
  background: linear-gradient(110deg, #f7f7ff, #eeedff);
  padding: 23px 25px;
  position: relative;
  overflow: hidden;
  isolation: isolate;
}
.hero h1 {
  margin: 7px 0;
  max-width: 76%;
}
.hero small {
  max-width: 76%;
}
.art {
  position: absolute;
  right: 0;
  top: 0;
  width: 240px;
  height: 100%;
  z-index: -1;
  background:
    repeating-linear-gradient(27deg, transparent 0 13px, #a59bea22 13px 14px),
    repeating-linear-gradient(-27deg, transparent 0 13px, #a59bea22 13px 14px);
  mask-image: linear-gradient(90deg, transparent, #000 36%);
}
.art i {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 90px;
  height: 90px;
  transform: translate(-50%, -50%) scaleY(0.5) rotate(45deg);
  background: #6557d6;
  box-shadow: 5px 5px #5747cb;
  border-radius: 6px;
  margin-top: 25px;
}
.art i:nth-child(2) {
  background: #958df0;
  box-shadow: 5px 5px #7972d9;
  margin-top: 0;
}
.art i:last-child {
  background: linear-gradient(120deg, #e1deff, #a299ff);
  box-shadow: 5px 5px #9387e7;
  margin-top: -25px;
  display: grid;
  place-items: center;
  color: white;
}
nav {
  display: flex;
  gap: clamp(8px, 2.2vw, 32px);
  margin: 12px 0 24px;
  overflow: auto;
  border-bottom: 1px solid var(--line);
}
nav button {
  padding: 13px 2px;
  border-radius: 0;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  white-space: nowrap;
}
nav .selected {
  color: var(--purple);
  border-color: currentColor;
  font-weight: 600;
}
header {
  flex-wrap: wrap;
  margin: 22px 0 12px;
}
progress {
  width: 84px;
  height: 6px;
  border: 0;
  border-radius: 8px;
  overflow: hidden;
}
progress::-webkit-progress-bar {
  background: #eeedfc;
}
progress::-webkit-progress-value {
  background: var(--purple);
}
.task {
  justify-content: flex-start;
  width: 100%;
  text-align: left;
  padding: 15px 16px;
  border-radius: 0;
}
.task + .task {
  border-top: 1px solid #eeeef4;
}
.done {
  color: var(--muted);
}
.task span:first-of-type {
  flex: 1;
  overflow-wrap: anywhere;
}
@container (max-width:555px) {
  nav svg,
  .art {
    display: none;
  }
  .hero h1 {
    max-width: 100%;
  }
}
</style>
