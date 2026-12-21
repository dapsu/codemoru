import { createApp } from 'vue'
import type { Bridge, ChatBridge, StudioBridge, LayoutBridge } from '../shared/contracts'
import App from './App.vue'

declare global {
  interface Window {
    codemoru: Bridge
    chat: ChatBridge
    studio: StudioBridge
    layout: LayoutBridge
  }
}
createApp(App).mount('#app')
