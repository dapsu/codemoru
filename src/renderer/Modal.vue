<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { X } from '@lucide/vue'
import { busy, error } from './workspace'
defineProps<{ title: string }>()
defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => {
  error.value = ''
  dialog.value?.showModal()
})
onUnmounted(() => {
  error.value = ''
})
</script>
<template>
  <dialog ref="dialog" @cancel.prevent="!busy && $emit('close')">
    <header>
      <h2>{{ title }}</h2>
      <button aria-label="닫기" :disabled="busy" @click="$emit('close')"><X /></button>
    </header>
    <slot />
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </dialog>
</template>
