<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { act, chat } from '../sessions/chat'
import type { Provider, BillingAction } from '../../shared/contracts'
import Modal from '../../renderer/Modal.vue'
const props = defineProps<{ provider: Provider }>()
defineEmits<{ close: [] }>()
const choice = ref(props.provider)
const info = computed(() => chat.value?.connections?.[choice.value])
const secret = ref('')
const save = ref(false)
const consent = ref(false)
const pending = ref(false)
const message = ref('')
async function check(login = false) {
  pending.value = true
  const ok = await act(
    login ? { kind: 'loginCodex' } : { kind: 'probe', provider: choice.value, route: 'subscription' }
  )
  message.value = ok ? '' : '연결하지 못했습니다. 실행 파일과 로그인 상태를 확인하세요.'
  pending.value = false
}
function clear() {
  secret.value = ''
  save.value = false
  consent.value = false
  message.value = ''
}
watch(choice, clear)
async function update(change: BillingAction) {
  pending.value = true
  const ok = await act({ kind: 'billing', provider: choice.value, change })
  clear()
  pending.value = false
  message.value = ok
    ? '연결 설정을 변경했습니다.'
    : '실행 중인 대화를 중단하거나 키체인 잠금과 입력한 키를 확인하세요.'
}
</script>
<template>
  <Modal title="AI 연결" @close="$emit('close')">
    <select v-model="choice" :disabled="pending" aria-label="연결 제공사">
      <option value="codex">Codex</option>
      <option value="claude">Claude</option>
    </select>
    <h3>구독 연결</h3>
    <p v-if="choice === 'codex'">
      CodeMoru 전용 Codex 프로필을 사용합니다. 처음에는 브라우저에서 ChatGPT로 로그인하세요.
    </p>
    <p v-else>
      공식 Claude Code에서 직접 로그인한 후 확인하세요. API 키로 로그인한 CLI는 구독으로 사용하지 않습니다.
    </p>
    <button class="outline" v-if="choice === 'codex'" :disabled="pending" @click="check(true)">
      ChatGPT로 로그인
    </button>
    <button class="outline" :disabled="pending" @click="check()">
      {{ pending ? '확인 중…' : '구독 연결 확인' }}
    </button>
    <p>{{ info?.note }}</p>
    <details v-if="info?.models.length">
      <summary>모델 {{ info.models.length }}개 · 스킬 {{ info.skills.length }}개</summary>
      {{ info.models.map((m) => m.displayName).join(', ') }}
      <p>{{ info.skills.join(', ') }}</p>
    </details>
    <p>구독 인증이 실패하거나 한도에 도달하면 중단합니다. API로 자동 전환하지 않습니다.</p>
    <h3>별도 과금 API · {{ info?.enabled ? '켜짐' : '꺼짐' }}</h3>
    <p>
      {{ choice === 'claude' ? 'Anthropic Agent SDK' : 'OpenAI API' }} 사용량에 따라 구독료와 별개로 비용이
      청구됩니다. 새 세션에서 API를 선택해야 사용됩니다.
    </p>
    <button class="outline" v-if="info?.enabled" :disabled="pending" @click="update({ kind: 'disable' })">
      API 끄기
    </button>
    <template v-else>
      <label
        ><input v-model="consent" type="checkbox" /> 별도 과금을 확인하고 이 제공사의 API 사용에
        동의합니다.</label
      >
      <input v-model="secret" type="password" autocomplete="off" placeholder="API 키" aria-label="API 키" />
      <label><input v-model="save" type="checkbox" /> macOS 키체인에 저장</label>
      <button
        class="primary"
        :disabled="!consent || !secret || pending"
        @click="update({ kind: 'enable', acknowledged: consent, key: secret, save })"
      >
        API 켜기
      </button>
      <button
        v-if="info?.saved"
        class="outline"
        :disabled="!consent || pending"
        @click="update({ kind: 'unlock', acknowledged: consent })"
      >
        키체인에서 불러와 켜기
      </button>
    </template>
    <button v-if="info?.saved" :disabled="pending" @click="update({ kind: 'forget' })">저장된 키 삭제</button>
    <p>재시작 시 API는 꺼집니다. 저장하지 않은 키는 다시 입력하세요.</p>
    <p role="status">{{ message }}</p>
  </Modal>
</template>
<style scoped>
h3 {
  font-size: 15px;
  margin: 20px 0 5px;
}
p,
label {
  display: block;
  font-size: 13px;
  color: #55596a;
  margin: 9px 0;
}
input[type='checkbox'] {
  width: auto;
}
button {
  margin: 6px 0;
}
</style>
