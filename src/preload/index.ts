import { contextBridge, ipcRenderer } from 'electron'
import { type Bridge, operations } from '../shared/contracts'

const bridge = Object.fromEntries(
  operations.map((kind) => [kind, (input: object) => ipcRenderer.invoke('codemoru', { ...input, kind })])
) as Bridge
contextBridge.exposeInMainWorld('codemoru', bridge)

import type { ChatBridge } from '../shared/contracts'
const chat: ChatBridge = {
  request: (input) => ipcRenderer.invoke('codemoru:chat', input),
  subscribe(listener) {
    const refresh = () => listener()
    ipcRenderer.on('codemoru:changed', refresh)
    return () => ipcRenderer.removeListener('codemoru:changed', refresh)
  }
}
contextBridge.exposeInMainWorld('chat', chat)
import type { StudioBridge } from '../shared/contracts'
const studio: StudioBridge = { request: (input) => ipcRenderer.invoke('codemoru:studio', input) }
contextBridge.exposeInMainWorld('studio', studio)
import type { LayoutBridge } from '../shared/contracts'
const layout: LayoutBridge = { request: (input) => ipcRenderer.invoke('codemoru:layout', input) }
contextBridge.exposeInMainWorld('layout', layout)
