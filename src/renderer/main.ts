import { createApp } from 'vue'
import type { Bridge, ChatBridge } from '../shared/contracts'
import App from './App.vue'

declare global {
  interface Window {
    codemoru: Bridge
    chat: ChatBridge
  }
}
createApp(App).mount('#app')
