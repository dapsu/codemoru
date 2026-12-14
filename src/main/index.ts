import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { type Command, type Result } from '../shared/contracts'
import { openStore } from './storage/open'
import { provision } from '../features/worktrees/provision'
import { catalog } from '../features/projects/catalog'
import { trustedRequest } from './ipc'

const recovery: Record<string, string> = {
  environment: '환경 파일이 포함된 브랜치입니다. 기존 워크트리를 연결하거나 연결 없이 시작하세요.',
  occupied: '사용 중인 브랜치입니다. 기존 워크트리를 연결하세요.',
  unavailable: '저장소나 워크트리 경로를 확인하고 다시 연결하세요.',
  changed: '연결 정보가 변경되었습니다. 새로고침 후 다시 확인하세요.',
  pending: '중단된 생성 요청을 먼저 다시 시도하세요.',
  exists: '이미 있는 브랜치입니다. 기존 브랜치에서 생성을 선택하세요.',
  branch: '유효한 브랜치 이름을 입력하세요.',
  base: '기준 브랜치를 다시 선택하세요.'
}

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
      const api = catalog(store)
      switch (command.kind) {
        case 'registerProject': {
          if (store.mode !== 'live') throw new Error()
          const choice = await dialog.showOpenDialog(win, {
            properties: ['openDirectory'],
            title: 'Git 저장소 선택'
          })
          if (!choice.canceled) await api.registerProject(choice.filePaths[0])
          break
        }
        case 'createSpace':
          await provision(store).createSpace(command.input)
          break
        case 'attach':
          await provision(store).attach(command.spaceId, command.path)
          break
        case 'select':
          api.select(command.projectId, command.spaceId)
          break
        case 'createGroup':
          api.createGroup(command.projectId, command.name, command.integrationRef)
          break
        case 'addTask':
          api.addTask(command.spaceId, command.title, command.stage)
          break
        case 'toggleTask':
          api.toggleTask(command.id)
          break
      }
      return { ok: true, data: await api.workspace() }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (Object.hasOwn(recovery, code)) return { ok: false, code, recovery: recovery[code] }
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
