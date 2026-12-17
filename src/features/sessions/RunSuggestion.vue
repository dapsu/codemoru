<script setup lang="ts">
import { computed, ref } from 'vue'
import { permissions, stages, providerNames, type RunProposal } from '../../shared/contracts'
import { studio } from '../../renderer/studio'
import { busy } from '../../renderer/workspace'
const props = defineProps<{ proposal: RunProposal }>()
defineEmits<{ cancel: []; chat: []; edit: []; start: [] }>()
const paid = computed(() => props.proposal.plan.steps.some((s) => s.route === 'api'))
const external = computed(() => props.proposal.skills.some((s) => s && s.method !== 'builtin'))
const refs = computed(
  () =>
    studio.value?.versions.filter((v) =>
      [...props.proposal.plan.refs, ...props.proposal.plan.decisions].includes(v.id)
    ) ?? []
)
const approved = ref(false)
</script>
<template>
  <section class="suggestion" aria-label="실행 제안">
    <strong>{{ proposal.intent.stages.map((k) => stages[k]).join(' → ') }}</strong>
    <p>{{ proposal.text }}</p>
    <p>{{ proposal.intent.reason }} · 대표 1개 · 추가 0개 · 예상 요청 {{ proposal.calls }}회</p>
    <ol>
      <li v-for="(step, i) in proposal.plan.steps" :key="step.id">
        <b>{{ proposal.roles[i].name }}</b> · {{ providerNames[step.provider] }} /
        {{ step.model || '기본 모델' }} /
        {{ step.route === 'demo' ? '데모' : step.route === 'api' ? '유료 API' : '구독 로그인' }}
        <div v-if="proposal.skills[i]">
          {{ proposal.skills[i]?.name }} · {{ proposal.skills[i]?.source }} {{ proposal.skills[i]?.version }}
        </div>
        <div v-else>{{ step.skill ? '스킬 재선택 필요' : '역할 지침만 적용' }}</div>
        <div>
          {{ permissions[step.permission] }}
          {{ step.depends.length ? ' · 선행 결과 ' + step.depends.join(', ') : '' }}
        </div>
        <div v-if="step.permission === 'references'">
          {{ refs.map((v) => v.title + ' v' + v.number).join(', ') }}
        </div>
      </li>
    </ol>
    <details>
      <summary>전달할 지침과 자료</summary>
      <p v-for="role in proposal.roles" :key="role.id">{{ role.name }} · {{ role.instructions }}</p>
      <p v-for="g in proposal.plan.guidance.filter((g) => g.text)" :key="g.scope">{{ g.text }}</p>
      <p v-for="v in refs" :key="v.id">{{ v.topic }} / {{ v.title }} v{{ v.number }} · {{ v.body }}</p>
    </details>
    <p>파일 수정과 명령 실행은 차단됩니다.</p>
    <p v-for="issue in proposal.issues" :key="issue" class="error">{{ issue }}</p>
    <label v-if="external"
      ><input type="checkbox" v-model="approved" />설치 스킬 원본 지침 전송 또는 직접 호출에
      동의합니다.</label
    >
    <p v-if="paid" class="error">유료 API 사용량에 따라 별도로 과금됩니다.</p>
    <div class="row">
      <button
        class="primary"
        :disabled="busy || !!proposal.issues.length || (external && !approved)"
        @click="$emit('start')"
      >
        {{ paid ? '과금 확인 후 ' : '' }}단일로 실행
      </button>
      <button class="outline" :disabled="busy" @click="$emit('edit')">구성 변경</button>
      <button :disabled="busy" @click="$emit('chat')">일반 대화로 보내기</button>
      <button :disabled="busy" @click="$emit('cancel')">취소</button>
    </div>
  </section>
</template>
<style scoped>
.suggestion {
  padding: 12px;
  background: #f6f6fc;
  border-radius: 10px;
  overflow-wrap: anywhere;
  max-height: 42vh;
  overflow: auto;
  font-size: 13px;
  line-height: 1.5;
}
strong {
  color: var(--purple);
}
p {
  margin: 6px 0;
  white-space: pre-wrap;
}
ol {
  padding-left: 20px;
}
li {
  margin-bottom: 8px;
}
li div {
  color: var(--muted);
  font-size: 12px;
}
.row {
  flex-wrap: wrap;
  margin-top: 8px;
}
input {
  width: auto;
}
</style>
