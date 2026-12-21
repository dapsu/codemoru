<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import type { Layout, LayoutNode } from '../../shared/contracts'
import { space, state } from '../../renderer/workspace'
import { documents } from '../../renderer/studio'
import { chat } from '../sessions/chat'
import PaneTree from './PaneTree.vue'
import { controllerKey, type PaneController } from './controller'
import { closeTab, defaultLayout, moveTab, normalize, openTab, panes, resize } from './panes'

// 이 컴포넌트는 스페이스마다 새로 만들어진다. 배치는 여기서만 바꾸고 스페이스 단위로 저장한다.
const emit = defineEmits<{ sessions: [open: boolean] }>()
const spaceId = space.value!.id
const mode = state.value!.mode
const host = ref<HTMLElement>()
const layout = shallowRef<Layout>()
const dragging = ref('')
const bounds = () => {
  const box = host.value?.getBoundingClientRect()
  return { width: box?.width ?? 0, height: box?.height ?? 0 }
}
let timer: number | undefined
function save() {
  window.clearTimeout(timer)
  timer = undefined
  if (layout.value)
    return window.layout.request({ mode, spaceId, kind: 'save', layout: JSON.parse(JSON.stringify(layout.value)) as Layout })
}
// 창 크기에 맞춘 보정만 화면에서 한다. 없어진 세션과 문서는 저장소가 정리하므로, 배치에 있는 것은 모두 아는 것으로 친다
function fit(next: Layout) {
  const size = bounds()
  const ids = (prefix: string) =>
    panes(next)
      .flatMap((p) => p.tabs)
      .filter((t) => t.startsWith(prefix))
      .map((t) => t.slice(prefix.length))
  return size.width ? normalize(next, { sessions: ids('session:'), docs: ids('doc:'), bounds: size }) : next
}
// 선택된 세션은 'AI 세션' 탭이 보여 준다. 같은 세션의 고정 탭이 함께 열려 있으면 초안이 두 화면으로 갈리므로 고정 탭을 닫는다
function single(next: Layout) {
  const pinned = 'session:' + (chat.value?.selected ?? '')
  const tabs = panes(next).flatMap((p) => p.tabs)
  return tabs.includes('session') && tabs.includes(pinned) ? closeTab(next, pinned) : next
}
let revision = 0
function update(next: Layout) {
  revision++
  layout.value = fit(single(next))
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void save(), 200)
}
const current = () => layout.value ?? defaultLayout(spaceId)
let alive = true
let again: number | undefined
async function restore() {
  window.clearTimeout(again)
  const seen = revision
  await save()
  const restored = await window.layout.request({ mode, spaceId, kind: 'restore', bounds: bounds() })
  if (!alive) return
  if (seen !== revision) {
    // 기다리는 사이 배치를 바꿨으면 받은 값은 옛것이다. 덮어쓰지 않고 조작이 멎은 뒤 다시 맞춘다
    again = window.setTimeout(() => void restore(), 300)
    return
  }
  if (restored) {
    layout.value = restored
    if (single(restored) !== restored) update(restored)
  } else if (!layout.value) layout.value = defaultLayout(spaceId)
}
onMounted(restore)
onBeforeUnmount(() => {
  alive = false
  window.clearTimeout(again)
  observer.disconnect()
  if (timer !== undefined) void save()
})
// 세션이나 문서가 생기거나 없어지면 저장소 기준으로 배치를 다시 맞춘다
const known = computed(() =>
  [...(chat.value?.sessions.map((s) => s.id) ?? []), '|', ...documents.value.map((v) => v.docId)].join(',')
)
watch(known, () => void restore())
watch(
  () => chat.value?.selected,
  () => {
    if (layout.value && single(layout.value) !== layout.value) update(layout.value)
  }
)
const observer = new ResizeObserver(() => {
  if (layout.value) layout.value = fit(layout.value)
})
onMounted(() => host.value && observer.observe(host.value))
watch(layout, (value) => emit('sessions', !!value && panes(value).some((p) => p.tabs.includes('session'))), {
  immediate: true
})

function open(tab: string, paneId?: string) {
  const now = current()
  const all = panes(now)
  if (tab === 'session' && !all.some((p) => p.tabs.includes(tab)) && all.length === 1) {
    // 첫 세션 탭은 개요 오른쪽에 나란히 연다
    update(resize(moveTab(openTab(now, tab), tab, all[0].id, 'right'), [], 0.64))
    return
  }
  update(openTab(now, tab, paneId ?? all.at(-1)?.id))
}
const controller: PaneController = {
  layout,
  dragging,
  label(tab) {
    if (tab === 'overview') return '개요'
    if (tab === 'session') return 'AI 세션'
    if (tab === 'diff') return 'Diff'
    const id = tab.slice(tab.indexOf(':') + 1)
    return tab.startsWith('doc:')
      ? (documents.value.find((v) => v.docId === id)?.title ?? '문서')
      : (chat.value?.sessions.find((s) => s.id === id)?.title ?? '세션')
  },
  choices() {
    const opened = new Set(panes(current()).flatMap((p) => p.tabs))
    return [
      { value: 'overview', label: '개요' },
      { value: 'session', label: 'AI 세션' },
      { value: 'diff', label: 'Diff' },
      ...(chat.value?.sessions.map((s) => ({ value: 'session:' + s.id, label: '세션 고정 · ' + s.title })) ?? []),
      ...documents.value.map((v) => ({ value: 'doc:' + v.docId, label: '문서 · ' + v.title }))
    ].filter(
      (c) => !opened.has(c.value) && !(opened.has('session') && c.value === 'session:' + chat.value?.selected)
    )
  },
  splittable: (tab, paneId) => moveTab(current(), tab, paneId, 'right') !== current(),
  activate: (tab) => update(openTab(current(), tab)),
  open,
  close: (tab) => update(closeTab(current(), tab)),
  move: (tab, paneId, edge) => update(moveTab(current(), tab, paneId, edge)),
  resize: (path, ratio) => update(resize(current(), path, ratio)),
  maximize: (paneId) => update({ ...current(), maximized: paneId })
}
provide(controllerKey, controller)
const shown = computed<LayoutNode | undefined>(() => {
  const value = layout.value
  if (!value) return undefined
  const pane = panes(value).find((p) => p.id === value.maximized)
  return pane ? { kind: 'pane', pane } : value.root
})
defineExpose({
  open,
  reset: () => update(defaultLayout(spaceId)),
  // 세션 탭이 다른 탭이나 최대화된 패널에 가려 있으면 닫지 않고 앞으로 가져온다
  toggleSession: () => {
    const now = current()
    const holder = panes(now).find((p) => p.tabs.includes('session'))
    const visible = holder?.active === 'session' && (!now.maximized || now.maximized === holder.id)
    if (visible) controller.close('session')
    else open('session')
  }
})
</script>
<template>
  <div ref="host" class="workspace">
    <PaneTree v-if="shown" :node="shown" :path="[]" />
  </div>
</template>
<style scoped>
.workspace {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
</style>
