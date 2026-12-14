import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { type Command, type Result } from '../shared/contracts'
import { openStore } from './storage/open'
import { trustedRequest } from './ipc'

async function start() {
  const root = app.getPath('userData')
  const profile = join(root, 'profile')
  const live = existsSync(profile) && readFileSync(profile, 'utf8') === 'live'
  let store = openStore(live ? 'live' : 'demo', root)
  const page = pathToFileURL(join(__dirname, '../renderer/index.html')).href
  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 860,
    minHeight: 580,
    backgroundColor: '#f7f8fb',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  let busy = false
  ipcMain.handle('codemoru', async (event, command: Command): Promise<Result> => {
    if (!trustedRequest(event, win.webContents, page, command?.kind)) {
      return { ok: false, code: 'denied', recovery: '앱을 다시 열어 주세요.' }
    }
    if (busy) return { ok: false, code: 'busy', recovery: '진행 중인 작업이 끝나면 다시 시도하세요.' }
    busy = true
    try {
      if (command.kind === 'switchMode') {
        if (command.mode !== 'live' && command.mode !== 'demo') throw new Error()
        const next = openStore(command.mode, root)
        writeFileSync(profile, command.mode)
        store.close()
        store = next
      }
      return { ok: true, data: { mode: store.mode, projects: await store.listProjects() } }
    } catch {
      return { ok: false, code: 'failed', recovery: '입력과 저장 경로를 확인하고 다시 시도하세요.' }
    } finally {
      busy = false
    }
  })
  win.on('close', (event) => {
    if (busy) event.preventDefault()
  })
  app.on('will-quit', () => store.close())
  await win.loadURL(page)
}
app.on('window-all-closed', () => app.quit())
if (app.requestSingleInstanceLock()) void app.whenReady().then(start)
else app.quit()
