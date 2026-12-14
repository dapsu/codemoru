<script setup lang="ts">
import { api, busy, error, run, state } from './workspace'

run(api.workspace({}))
</script>
<template>
  <main v-if="state">
    <h1>CodeMoru</h1>
    <p v-for="project in state.projects" :key="project.id">{{ project.name }}</p>
    <button :disabled="busy" @click="run(api.switchMode({ mode: state.mode === 'demo' ? 'live' : 'demo' }))">
      {{ state.mode === 'demo' ? '실사용으로 전환' : '데모로 전환' }}
    </button>
  </main>
  <p v-if="error" role="alert">{{ error }}</p>
</template>
