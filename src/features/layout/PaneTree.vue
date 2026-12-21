<script setup lang="ts">
import { inject, ref } from 'vue'
import { Columns2, Maximize2, Minimize2, Rows2, X } from '@lucide/vue'
import type { LayoutNode } from '../../shared/contracts'
import Overview from '../projects/Overview.vue'
import ChatPanel from '../sessions/ChatPanel.vue'
import DocPane from './DocPane.vue'
import DiffPane from './DiffPane.vue'
import { controllerKey } from './controller'
import type { Edge } from './panes'
const props = defineProps<{ node: LayoutNode; path: ('first' | 'second')[] }>()
const ctrl = inject(controllerKey)!
const edge = ref<Edge>()
// 가장자리 4분의 1에 놓으면 그쪽으로 나누고, 가운데에 놓으면 같은 패널의 탭이 된다
function zone(event: DragEvent): Edge {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = (event.clientX - box.left) / box.width,
    y = (event.clientY - box.top) / box.height
  return x < 0.25 ? 'left' : x > 0.75 ? 'right' : y < 0.25 ? 'top' : y > 0.75 ? 'bottom' : 'center'
}
function start(event: DragEvent, tab: string) {
  event.dataTransfer?.setData('text/plain', tab)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  ctrl.dragging.value = tab
}
function drop(event: DragEvent, paneId: string) {
  const tab = ctrl.dragging.value
  ctrl.dragging.value = ''
  edge.value = undefined
  if (tab) ctrl.move(tab, paneId, zone(event))
}
function resize(event: PointerEvent) {
  if (props.node.kind !== 'split') return
  const row = props.node.direction === 'row'
  const box = (event.currentTarget as HTMLElement).parentElement!.getBoundingClientRect()
  const move = (e: PointerEvent) =>
    ctrl.resize(props.path, row ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height)
  const stop = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  event.preventDefault()
}
function choose(event: Event, paneId: string) {
  const select = event.target as HTMLSelectElement
  if (select.value) ctrl.open(select.value, paneId)
  select.value = ''
}
</script>
<template>
  <div v-if="node.kind === 'split'" class="split" :data-direction="node.direction">
    <div class="side" :style="{ flex: node.ratio + ' 1 0' }">
      <PaneTree :node="node.first" :path="[...path, 'first']" />
    </div>
    <div
      class="divider"
      role="separator"
      :aria-orientation="node.direction === 'row' ? 'vertical' : 'horizontal'"
      title="끌어서 크기 조절"
      @pointerdown="resize"
    />
    <div class="side" :style="{ flex: 1 - node.ratio + ' 1 0' }">
      <PaneTree :node="node.second" :path="[...path, 'second']" />
    </div>
  </div>
  <div
    v-else
    class="pane"
    :data-pane="node.pane.id"
    @dragover.prevent="edge = ctrl.dragging.value ? zone($event) : undefined"
    @dragleave="edge = undefined"
    @drop.prevent="drop($event, node.pane.id)"
  >
    <div class="tabs" role="tablist">
      <div
        v-for="tab in node.pane.tabs"
        :key="tab"
        class="tab"
        role="tab"
        tabindex="0"
        draggable="true"
        :aria-selected="tab === node.pane.active"
        @click="ctrl.activate(tab)"
        @keydown.enter="ctrl.activate(tab)"
        @dragstart="start($event, tab)"
        @dragend="ctrl.dragging.value = ''"
      >
        <span>{{ ctrl.label(tab) }}</span>
        <button aria-label="탭 닫기" title="탭 닫기" @click.stop="ctrl.close(tab)"><X :size="13" /></button>
      </div>
      <select aria-label="탭 열기" title="탭 열기" @change="choose($event, node.pane.id)">
        <option value="">+ 탭</option>
        <option v-for="c in ctrl.choices()" :key="c.value" :value="c.value">{{ c.label }}</option>
      </select>
      <span class="spacer" />
      <button
        title="오른쪽으로 분리"
        :disabled="!ctrl.splittable(node.pane.active, node.pane.id)"
        @click="ctrl.move(node.pane.active, node.pane.id, 'right')"
      >
        <Columns2 :size="15" />
      </button>
      <button
        title="아래로 분리"
        :disabled="!ctrl.splittable(node.pane.active, node.pane.id)"
        @click="ctrl.move(node.pane.active, node.pane.id, 'bottom')"
      >
        <Rows2 :size="15" />
      </button>
      <button
        v-if="ctrl.layout.value?.maximized === node.pane.id"
        title="원래 크기로"
        @click="ctrl.maximize(null)"
      >
        <Minimize2 :size="15" />
      </button>
      <button v-else title="최대화" @click="ctrl.maximize(node.pane.id)"><Maximize2 :size="15" /></button>
    </div>
    <div class="body" role="tabpanel">
      <div v-if="node.pane.active === 'overview'" class="page">
        <Overview @session="ctrl.open('session')" />
      </div>
      <div v-else-if="node.pane.active === 'session'" class="chat-host">
        <ChatPanel @overview="ctrl.open('overview')" />
      </div>
      <div v-else-if="node.pane.active.startsWith('session:')" class="chat-host">
        <ChatPanel
          :key="node.pane.active"
          :session-id="node.pane.active.slice(8)"
          @overview="ctrl.open('overview')"
        />
      </div>
      <div v-else-if="node.pane.active.startsWith('doc:')" class="page">
        <DocPane :key="node.pane.active" :doc-id="node.pane.active.slice(4)" />
      </div>
      <div v-else class="page"><DiffPane /></div>
    </div>
    <div v-if="edge" class="drop" :data-edge="edge" />
  </div>
</template>
<style scoped>
.split,
.side {
  display: flex;
  min-width: 0;
  min-height: 0;
}
.split {
  flex: 1;
}
.split[data-direction='column'] {
  flex-direction: column;
}
.divider {
  flex: none;
  background: var(--line);
  touch-action: none;
}
[data-direction='row'] > .divider {
  width: 5px;
  cursor: col-resize;
}
[data-direction='column'] > .divider {
  height: 5px;
  cursor: row-resize;
}
.divider:hover {
  background: #b7b1f0;
}
.pane {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.tabs {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  padding: 4px 8px 0;
  border-bottom: 1px solid var(--line);
  background: #fafafd;
  overflow-x: auto;
}
.tab {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 6px 6px 10px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 8px 8px 0 0;
  color: var(--muted);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}
.tab[aria-selected='true'] {
  background: white;
  border-color: var(--line);
  color: var(--purple);
  font-weight: 600;
}
.tab button {
  padding: 2px;
  color: inherit;
}
.tabs select {
  width: auto;
  padding: 3px 4px;
  font-size: 12px;
  border: 0;
  background: transparent;
  color: var(--muted);
}
.spacer {
  flex: 1;
}
.tabs > button {
  padding: 4px;
  color: var(--muted);
}
.body {
  display: flex;
  flex: 1;
  min-height: 0;
}
.chat-host {
  flex: 1;
  min-width: 0;
  background: #fcfcfe;
}
.drop {
  position: absolute;
  inset: 0;
  background: #6155de22;
  outline: 2px solid #6155de;
  pointer-events: none;
}
.drop[data-edge='left'] {
  right: 50%;
}
.drop[data-edge='right'] {
  left: 50%;
}
.drop[data-edge='top'] {
  bottom: 50%;
}
.drop[data-edge='bottom'] {
  top: 50%;
}
</style>
