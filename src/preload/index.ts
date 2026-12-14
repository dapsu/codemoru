import { contextBridge, ipcRenderer } from 'electron'
import { type Bridge, operations } from '../shared/contracts'

const bridge = Object.fromEntries(
  operations.map((kind) => [kind, (input: object) => ipcRenderer.invoke('codemoru', { ...input, kind })])
) as Bridge
contextBridge.exposeInMainWorld('codemoru', bridge)
