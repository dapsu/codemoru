import { createApp } from 'vue'
import type { Bridge } from '../shared/contracts'
import App from './App.vue'

declare global {
  interface Window {
    codemoru: Bridge
  }
}
createApp(App).mount('#app')
