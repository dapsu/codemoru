<script setup lang="ts">
import { ref } from 'vue'
import { PanelLeft, PanelRight, GitBranch, FolderPlus, RefreshCw } from '@lucide/vue'
import Sidebar from '../features/projects/Sidebar.vue'
import Overview from '../features/projects/Overview.vue'
import { api, busy, error, group, project, run, space, state } from './workspace'
import './style.css'
const left = ref(true)
const right = ref(true)
run(api.workspace({}))
</script>
<template>
  <Sidebar
    v-if="left && state"
    :key="state.projectId ?? state.mode"
    @hide="left = false"
  />
  <main v-if="state">
    <header class="bar">
      <button v-if="!left" title="사이드바 열기" @click="left = true"><PanelLeft /></button>
      <small>{{ project?.name || 'CodeMoru' }}　/　{{ group?.name || '그룹 없음' }}　/</small>
      <strong>{{ space?.topic || '시작하기' }}</strong>
      <button v-if="project" title="새로고침" @click="run(api.workspace({}))"><RefreshCw /></button>
      <button v-if="project" title="작업 환경" @click="right = !right"><PanelRight /></button>
    </header>
    <div class="panes">
      <div class="page">
        <Overview v-if="space" :key="space.id" />
        <article v-else class="welcome">
          <FolderPlus :size="40" color="#6155de" />
          <h1>{{ project ? '저장소를 등록했습니다' : '로컬 저장소를 등록하세요' }}</h1>
          <p>
            {{
              project
                ? '사이드바에서 그룹을 추가할 수 있습니다.'
                : 'Git 저장소를 선택하면 기존 워크트리와 브랜치를 확인합니다.'
            }}
          </p>
          <button v-if="!project" class="primary" @click="run(api.registerProject({}))">저장소 선택</button>
        </article>
      </div>
      <section v-if="project && right" class="details">
        <h2 class="row"><GitBranch color="#6155de" />작업 환경</h2>
        <p v-if="state.offline" class="error">저장소를 찾을 수 없습니다. 폴더를 다시 등록하세요.</p>
        <dl>
          <dt>저장소</dt>
          <dd>{{ project.root || project.name + ' · 데모' }}</dd>
          <dt>기본 PR 대상</dt>
          <dd>{{ project.prTarget || '미확인' }}</dd>
          <dt>그룹 통합 브랜치</dt>
          <dd>{{ group?.integrationRef || '미지정' }}</dd>
          <dt>작업 브랜치</dt>
          <dd>{{ space?.branch || '없음' }}</dd>
        </dl>
        <small v-if="state.mode === 'demo'">예시 데이터입니다. 실제 Git 작업은 실행되지 않습니다.</small>
        <small v-else>로컬에 저장된 브랜치 정보입니다. 원격 최신 상태는 확인하지 않았습니다.</small>
      </section>
    </div>
  </main>
  <div v-if="error" class="toast" role="alert">{{ error }}<button @click="error = ''">닫기</button></div>
  <div v-if="busy" class="loading"></div>
</template>
