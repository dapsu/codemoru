<script setup lang="ts">
import { ref } from 'vue'
import { PanelLeft, PanelRight, GitBranch, FolderPlus, RefreshCw } from '@lucide/vue'
import ChatPanel from '../features/sessions/ChatPanel.vue'
import NewSpace from '../features/worktrees/NewSpace.vue'
import SpaceActions from '../features/access/SpaceActions.vue'
import Sidebar from '../features/projects/Sidebar.vue'
import Overview from '../features/projects/Overview.vue'
import { api, busy, error, group, project, run, space, state } from './workspace'
import './style.css'
const left = ref(true)
const right = ref(true)
const conversation = ref(false)
const creating = ref(false)
const reconnect = ref<string>()

function openSession() {
  conversation.value = true
  right.value = true
}
function toggleChat() {
  conversation.value = !conversation.value || !right.value
  right.value = true
}
function toggleDetails() {
  right.value = conversation.value || !right.value
  conversation.value = false
}
function closeSpaceDialog() {
  creating.value = false
  reconnect.value = undefined
}

run(api.workspace({}))
</script>
<template>
  <Sidebar
    v-if="left && state"
    :key="state.projectId ?? state.mode"
    @hide="left = false"
    @new-space="creating = true"
  />
  <main v-if="state">
    <header class="bar">
      <button v-if="!left" title="사이드바 열기" @click="left = true"><PanelLeft /></button>
      <small>{{ project?.name || 'CodeMoru' }}　/　{{ group?.name || '그룹 없음' }}　/</small>
      <strong>{{ space?.topic || '시작하기' }}</strong>
      <button v-if="project" title="새로고침" @click="run(api.workspace({}))"><RefreshCw /></button>
      <button v-if="space" :class="{ active: conversation && right }" @click="toggleChat">AI 세션</button>
      <button v-if="project" title="작업 환경" @click="toggleDetails"><PanelRight /></button>
    </header>
    <div v-for="input in state.pending" :key="JSON.stringify(input)" class="row pending">
      {{ input.topic }} · 중단된 스페이스 생성
      <button class="outline" @click="run(api.createSpace({ input }))">다시 시도</button>
    </div>
    <div class="panes">
      <div class="page">
        <Overview @session="openSession" v-if="space" :key="space.id" />
        <article v-else class="welcome">
          <FolderPlus :size="40" color="#6155de" />
          <h1>{{ project ? '첫 스페이스를 만들어 보세요' : '로컬 저장소를 등록하세요' }}</h1>
          <p>
            {{
              project
                ? '업무 주제와 작업 환경을 선택하세요.'
                : 'Git 저장소를 선택하면 기존 워크트리와 브랜치를 확인합니다.'
            }}
          </p>
          <button v-if="project" class="primary" @click="creating = true">새 스페이스</button>
          <button v-else class="primary" @click="run(api.registerProject({}))">저장소 선택</button>
        </article>
      </div>
      <div class="chat-pane" v-if="space && right && conversation">
        <ChatPanel :key="space.id" @overview="conversation = false" />
      </div>
      <section v-else-if="project && right" class="details">
        <h2 class="row"><GitBranch color="#6155de" />작업 환경</h2>
        <p v-if="state.offline" class="error">저장소를 찾을 수 없습니다. 폴더를 다시 등록하세요.</p>
        <p v-if="space?.connection === 'changed'" class="error">
          작업 브랜치가 바뀌어 쓰기를 중지했습니다. 연결을 해제한 뒤 현재 브랜치를 확인하고 다시 연결하세요.
        </p>
        <p v-else-if="space?.connection === 'missing'" class="error">
          워크트리를 찾을 수 없습니다. 경로를 복구하거나 연결을 해제한 뒤 다시 연결하세요.
        </p>
        <dl>
          <dt>저장소</dt>
          <dd>{{ project.root || project.name + ' · 데모' }}</dd>
          <dt>기본 PR 대상</dt>
          <dd>{{ project.prTarget || '미확인' }}</dd>
          <dt>그룹 통합 브랜치</dt>
          <dd>{{ group?.integrationRef || '미지정' }}</dd>
          <dt>작업 브랜치</dt>
          <dd>{{ space?.branch || '없음' }}</dd>
          <template v-if="space?.worktreeId">
            <dt>워크트리 경로</dt>
            <dd>{{ state.worktrees.find((t) => t.id === space?.worktreeId)?.path || '경로 확인 필요' }}</dd>
          </template>
        </dl>
        <button
          v-if="space && !space.worktreeId && !space.archived && state.worktrees.length"
          class="outline"
          @click="reconnect = space.id"
        >
          워크트리 연결
        </button>
        <small v-if="state.mode === 'demo'">예시 데이터입니다. 실제 Git 작업은 실행되지 않습니다.</small>
        <small v-else>로컬에 저장된 브랜치 정보입니다. 원격 최신 상태는 확인하지 않았습니다.</small>
        <SpaceActions />
      </section>
    </div>
    <NewSpace v-if="creating || reconnect" :reconnect="reconnect" @close="closeSpaceDialog" />
  </main>
  <div v-if="error" class="toast" role="alert">{{ error }}<button @click="error = ''">닫기</button></div>
  <div v-if="busy" class="loading"></div>
</template>
