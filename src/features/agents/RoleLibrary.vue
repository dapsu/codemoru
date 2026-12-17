<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { permissions, providerNames, type RoleDefault, type SkillOption } from '../../shared/contracts'
import { studio, request } from '../../renderer/studio'
import { busy, state } from '../../renderer/workspace'
import { chat } from '../sessions/chat'
defineProps<{ options: Record<string, SkillOption[]> }>()
const emit = defineEmits<{ saved: [] }>()
const library = computed(() => studio.value!.library)
const id = ref('analyst'),
  form = ref<RoleDefault>()
const saved = ref(false)
watch(
  id,
  () => {
    const role = library.value.roles.find((r) => r.id === id.value)!
    form.value = library.value.defaults[id.value]
      ? structuredClone(library.value.defaults[id.value])
      : {
          role: role.id,
          instructions: role.instructions,
          tools: [...role.tools],
          provider: 'codex',
          model: '',
          skill: 'auto'
        }
    saved.value = false
  },
  { immediate: true }
)
async function save() {
  if (form.value && (await request({ kind: 'roleDefault', settings: form.value }))) {
    saved.value = true
    emit('saved')
  }
}
</script>
<template>
  <details>
    <summary>역할별 기본 설정</summary>
    <form v-if="form" @submit.prevent="save" @input="saved = false">
      <label
        >편집할 역할<select v-model="id">
          <option v-for="r in library.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select></label
      >
      <label>기본 지침<textarea v-model="form.instructions" required maxlength="4000" /></label>
      <div class="row">
        <label v-for="(name, k) in permissions" :key="k"
          ><input type="checkbox" v-model="form.tools" :value="k" /> {{ name }}</label
        >
      </div>
      <div class="row">
        <select v-model="form.provider" aria-label="기본 제공사" @change="form.model = ''">
          <option v-for="(name, k) in providerNames" :key="k" :value="k">{{ name }}</option>
        </select>
        <select v-model="form.model" aria-label="기본 모델">
          <option value="">기본 모델</option>
          <option v-if="state?.mode === 'demo'">Loopbox</option>
          <option v-for="m in chat?.connections?.[form.provider].models" :key="m.value" :value="m.value">
            {{ m.displayName }}
          </option>
        </select>
      </div>
      <label
        >기본 스킬<select v-model="form.skill">
          <option value="auto">업무에 따라 자동</option>
          <option value="">스킬 없음</option>
          <option v-for="s in options[form.provider]" :key="s.key" :value="s.key" :disabled="!!s.reason">
            {{ s.source }} {{ s.version }} / {{ s.name }} {{ s.reason }}
          </option>
        </select></label
      >
      <button class="outline" :disabled="busy || !form.tools.length || !form.instructions.trim()">
        기본 설정 저장
      </button>
      <small v-if="saved">저장했습니다. 다음 추천에 적용됩니다.</small>
    </form>
  </details>
</template>
<style scoped>
.row {
  margin: 8px 0;
  flex-wrap: wrap;
}
.row select {
  flex: 1;
}
.row input {
  width: auto;
}
</style>
