<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { Plus } from '@lucide/vue'
import Modal from '../../renderer/Modal.vue'
import { busy, space } from '../../renderer/workspace'
import { documents, request } from '../../renderer/studio'
import { act, chat } from '../sessions/chat'
import {
  frameVerdicts,
  type CaptureInput,
  type Frame,
  type FrameComparison,
  type PreviewView
} from '../../shared/contracts'
import { frameUrl } from './isolated'
const board = shallowRef<PreviewView>()
const archived = computed(() => !!space.value?.archived)
const left = ref('')
const right = ref('')
const comparison = shallowRef<FrameComparison>()
function accept(view?: PreviewView) {
  if (!view) return false
  board.value = view
  const ids = view.frames.map((f) => f.id)
  if (!ids.includes(left.value)) left.value = ids[0] ?? ''
  if (!ids.includes(right.value)) right.value = ids.find((id) => id !== left.value) ?? ''
  return true
}
void request({ kind: 'preview' }).then((result) => accept(result?.preview))
const frame = (id: string) => board.value?.frames.find((f) => f.id === id)
// 판정은 메인 프로세스가 저장된 기록으로 다시 계산한다
watch(
  [left, right],
  async ([a, b]) => {
    comparison.value = undefined
    if (!a || !b) return
    const result = await request({ kind: 'compareFrames', left: a, right: b })
    if (left.value === a && right.value === b) comparison.value = result?.comparison
  },
  { immediate: true }
)
const name = (f: Frame) => (f.kind === 'mock' ? '시안 · ' : '실제 · ') + f.label
const conditions = (f: Frame) =>
  f.kind === 'mock'
    ? '격리된 시안 · 앱 기능과 네트워크 없음'
    : [f.viewport, f.browser, f.data, f.login].join(' · ') + (f.width ? ' · ' + f.width + '×' + f.height : '')

const mocking = ref(false)
const versionId = ref('')
const label = ref('')
async function addMock() {
  const result = await request({ kind: 'addMock', versionId: versionId.value, label: label.value })
  if (!accept(result?.preview)) return
  mocking.value = false
  label.value = ''
}
const capturing = ref<CaptureInput>()
async function addCapture() {
  if (!capturing.value) return
  const result = await request({ kind: 'addCapture', input: capturing.value })
  if (accept(result?.preview)) capturing.value = undefined
}
const mocks = computed(() => board.value?.frames.filter((f) => f.kind === 'mock') ?? [])
const target = ref('')
const feedback = ref('')
const sessionId = ref('')
watch(mocks, (items) => {
  if (!items.some((f) => f.id === target.value)) target.value = items[0]?.id ?? ''
})
async function addFeedback() {
  const result = await request({
    kind: 'addFeedback',
    frameId: target.value,
    text: feedback.value,
    sessionId: sessionId.value || undefined
  })
  if (!accept(result?.preview)) return
  feedback.value = ''
  // 고른 세션의 입력 초안이 바뀌었다
  if (sessionId.value) void act({ kind: 'list' })
}
</script>
<template>
  <section v-if="board">
    <header>
      <h2>화면 비교</h2>
      <small>{{ board.frames.length }}개 화면</small>
      <button v-if="!archived" @click="mocking = true"><Plus />시안 등록</button>
      <button
        v-if="!archived"
        @click="capturing = { label: '', viewport: '', browser: '', data: '', login: '' }"
      >
        <Plus />실제 캡처 추가
      </button>
    </header>
    <p v-if="!board.frames.length" class="card note">
      HTML로 쓴 시안 문서를 등록하면 격리된 영역에서 직접 눌러 볼 수 있습니다. 실제 화면은 직접 찍은 캡처로만
      추가하며, 캡처가 없으면 미확인입니다.
    </p>
    <template v-else>
      <div class="row pick">
        <label
          >왼쪽<select v-model="left">
            <option v-for="f in board.frames" :key="f.id" :value="f.id">{{ name(f) }}</option>
          </select></label
        >
        <label
          >오른쪽<select v-model="right">
            <option value="">없음</option>
            <option v-for="f in board.frames" :key="f.id" :value="f.id">{{ name(f) }}</option>
          </select></label
        >
      </div>
      <p class="card note" role="status" :data-verdict="comparison?.verdict ?? 'unverified'">
        <b>{{ frameVerdicts[comparison?.verdict ?? 'unverified'] }}</b>
        {{ comparison?.reason || (right ? '' : '비교할 화면을 고르세요. 캡처가 없으면 미확인입니다.') }}
        <template v-if="comparison?.verdict === 'comparable'">
          변경 영역 {{ comparison.cells.length }}곳 · 화면의 {{ Math.round(comparison.ratio * 100) }}%
        </template>
      </p>
      <div class="panes">
        <figure v-for="(id, side) in [left, right]" :key="side + id">
          <template v-if="frame(id)">
            <figcaption>
              <b>{{ name(frame(id)!) }}</b>
              <small>{{ conditions(frame(id)!) }}</small>
            </figcaption>
            <iframe
              v-if="frame(id)!.kind === 'mock'"
              :src="frameUrl('mock', id)"
              :title="name(frame(id)!)"
              sandbox="allow-scripts"
              referrerpolicy="no-referrer"
            />
            <div v-else class="shot">
              <img :src="frameUrl('capture', id)" :alt="name(frame(id)!)" />
              <template v-if="side === 1 && comparison?.verdict === 'comparable' && frame(id)!.width">
                <i
                  v-for="(c, i) in comparison.cells"
                  :key="i"
                  :style="{
                    left: (c.x / frame(id)!.width!) * 100 + '%',
                    top: (c.y / frame(id)!.height!) * 100 + '%',
                    width: (c.width / frame(id)!.width!) * 100 + '%',
                    height: (c.height / frame(id)!.height!) * 100 + '%'
                  }"
                />
              </template>
            </div>
          </template>
          <p v-else class="empty">화면 없음 · 미확인</p>
        </figure>
      </div>
    </template>

    <template v-if="mocks.length">
      <header>
        <h2>시안 피드백</h2>
        <small>{{ board.feedback.length }}개</small>
      </header>
      <form v-if="!archived" class="card note" @submit.prevent="addFeedback">
        <label
          >대상 시안<select v-model="target">
            <option v-for="f in mocks" :key="f.id" :value="f.id">{{ f.label }}</option>
          </select></label
        >
        <label>피드백<textarea v-model="feedback" rows="2" maxlength="4000" required /></label>
        <label
          >초안에 더할 세션<select v-model="sessionId">
            <option value="">없음 · 기록만</option>
            <option v-for="s in chat?.sessions ?? []" :key="s.id" :value="s.id">{{ s.title }}</option>
          </select></label
        >
        <small>피드백은 그 시안의 문서 버전에 묶여 기록됩니다. 세션을 골라도 초안에만 더하고 보내지 않습니다.</small>
        <button class="primary" :disabled="busy || !target || !feedback.trim()">피드백 기록</button>
      </form>
      <section v-if="board.feedback.length" class="card">
        <p v-for="f in board.feedback" :key="f.id" class="item">
          <b>{{ frame(f.frameId)?.label }}</b> · {{ f.text }}
          <small>{{ f.sessionId ? '세션 초안에 추가됨' : '기록만' }}</small>
        </p>
      </section>
    </template>

    <Modal v-if="mocking" title="시안 등록" @close="mocking = false">
      <form @submit.prevent="addMock">
        <label
          >시안 문서<select v-model="versionId" required>
            <option v-for="v in documents" :key="v.id" :value="v.id">{{ v.title }} · v{{ v.number }}</option>
          </select></label
        >
        <label>시안 이름<input v-model="label" maxlength="200" required /></label>
        <small
          >문서 본문을 HTML로 실행합니다. 시안은 앱 기능, 로컬 파일, 네트워크, 새 창을 쓸 수 없고 문서 안에 적은
          스크립트와 스타일만 동작합니다.</small
        >
        <button class="primary" :disabled="busy || !versionId || !label.trim()">시안 등록</button>
      </form>
    </Modal>
    <Modal v-if="capturing" title="실제 캡처 추가" @close="capturing = undefined">
      <form @submit.prevent="addCapture">
        <label>화면 이름<input v-model="capturing.label" maxlength="200" required /></label>
        <label>뷰포트<input v-model="capturing.viewport" maxlength="200" required placeholder="예: 1280x800" /></label>
        <label>브라우저<input v-model="capturing.browser" maxlength="200" required placeholder="예: Chrome 140" /></label>
        <label>테스트 데이터<input v-model="capturing.data" maxlength="200" required /></label>
        <label>로그인 상태<input v-model="capturing.login" maxlength="200" required /></label>
        <small
          >네 조건이 모두 같은 캡처끼리만 비교할 수 있습니다. 저장을 누르면 캡처 파일을 고릅니다. 앱은 화면을 대신
          찍거나 개발 서버를 띄우지 않습니다.</small
        >
        <button class="primary" :disabled="busy">캡처 파일 선택</button>
      </form>
    </Modal>
  </section>
</template>
<style scoped>
header {
  margin: 22px 0 12px;
}
.note {
  padding: 12px 14px;
  margin-bottom: 10px;
  overflow-wrap: anywhere;
  display: grid;
  gap: 8px;
}
.note[data-verdict='comparable'] b {
  color: #1a8a63;
}
.note[data-verdict='unverified'] b,
.note[data-verdict='draft'] b {
  color: #c0453a;
}
.pick label {
  flex: 1;
  min-width: 0;
}
.panes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
figure {
  margin: 0;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  background: #fff;
}
figcaption {
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  display: grid;
  overflow-wrap: anywhere;
}
iframe {
  display: block;
  width: 100%;
  height: 320px;
  border: 0;
  background: #fff;
}
.shot {
  position: relative;
  line-height: 0;
}
.shot img {
  width: 100%;
}
.shot i {
  position: absolute;
  background: #e5484d55;
  outline: 1px solid #e5484d;
}
.item {
  padding: 10px 14px;
  margin: 0;
  overflow-wrap: anywhere;
}
.item + .item {
  border-top: 1px solid var(--line);
}
.item small {
  display: block;
}
@container (max-width: 555px) {
  .panes {
    grid-template-columns: 1fr;
  }
}
</style>
