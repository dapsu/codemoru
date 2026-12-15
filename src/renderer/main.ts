import { createApp } from 'vue'
import type { Bridge, ChatBridge, StudioBridge } from '../shared/contracts'
import App from './App.vue'

declare global {
  interface Window {
    codemoru: Bridge
    chat: ChatBridge
    studio: StudioBridge
  }
}
createApp(App).mount('#app')
