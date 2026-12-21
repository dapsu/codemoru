import { studio } from './studio'
import type { StudioBridge, LayoutRequest, Layout } from '../shared/contracts'
import { layouts } from '../features/layout/store'
import { createClaudeAdapter } from '../features/providers/claude'
import { claudeTransport } from '../features/providers/claudeTransport'
import { createCodexAdapter, loginCodex } from '../features/providers/codex'
import { codexTransport } from '../features/providers/codexTransport'
import { controller } from '../features/sessions/controller'
import { app, BrowserWindow, ipcMain, dialog, shell, protocol } from 'electron'
import { allowRequest, mockResponse, parsePreviewUrl, scheme } from '../features/preview/isolated'
import { owner, previews } from '../features/preview/capture'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { type Command, type Result, type ChatRequest, type ChatResult } from '../shared/contracts'
import { openStore } from './storage/open'
import { leases } from '../features/access/lease'
import { actions } from '../features/access/policy'
import { provision } from '../features/worktrees/provision'
import { catalog } from '../features/projects/catalog'
import { trustedFrame, trustedRequest } from './ipc'

const recovery: Record<string, string> = {
  length: '메시지는 64,000자, Markdown 파일은 1 MB 이내여야 합니다. 선택한 자료나 본문을 줄이세요.',
  interrupted: '세션이 중단되었습니다. 연결을 확인하거나 새 실행을 시작하세요.',
  secret: '인증 정보가 포함된 내용은 저장하거나 보낼 수 없습니다.',
  skillSource: 'Superpowers 패키지 이름과 버전을 확인할 수 없습니다. 설치 루트를 선택하세요.',
  skillChanged: '스킬을 사용할 수 없습니다. 출처와 권한을 확인하고 다시 선택하세요.',
  expired: '이전 제안이 변경되었거나 만료되었습니다. 다시 추천받으세요.',
  cycle: '작업 의존성이 순환하거나 연결한 작업이 없습니다.',
  conflict: '서로 다른 지침에 같은 항목의 값이 다릅니다. 출처별 지침을 확인하세요.',
  configuration: '단일 세션의 제공사와 연결 경로를 통일하고 작업별 지시를 확인하세요.',
  connection: '제공사 연결과 모델을 확인하세요. 구독 실패 시 API로 전환하지 않습니다.',
  linked: '이미 연결된 파일입니다. 해당 앱 문서를 선택하세요.',
  ENOENT: '폴더나 파일이 없습니다. 기존 문서 폴더를 선택하세요.',
  environment: '환경 파일이 포함된 브랜치입니다. 기존 워크트리를 연결하거나 연결 없이 시작하세요.',
  deny: '이 작업은 허용되지 않습니다. 연결 상태와 대상 경로를 확인하세요.',
  shared: '다른 스페이스에서도 사용 중입니다. 먼저 해당 연결을 해제하세요.',
  busy: '쓰기 작업이 진행 중이거나 종료가 확인되지 않았습니다.',
  dirty: '변경 사항, 미추적·무시 파일 또는 환경 파일이 있어 제거할 수 없습니다.',
  unmerged: '병합 여부와 브랜치 사용 상태를 확인하세요. 강제로 삭제하지 않습니다.',
  occupied: '사용 중인 브랜치입니다. 기존 워크트리를 연결하세요.',
  unavailable: '저장소나 워크트리 경로를 확인하고 다시 연결하세요.',
  changed: '연결 정보가 변경되었습니다. 새로고침 후 다시 확인하세요.',
  pending: '중단된 생성 요청을 먼저 다시 시도하세요.',
  exists: '이미 있는 브랜치입니다. 기존 브랜치에서 생성을 선택하세요.',
  branch: '유효한 브랜치 이름을 입력하세요.',
  base: '기준 브랜치를 다시 선택하세요.'
}

// 시안과 캡처는 앱 페이지와 다른 출처에서 내준다. 앱이 준비되기 전에 등록해야 한다.
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }])

async function start() {
  const root = app.getPath('userData')
  const profile = join(root, 'profile')
  const live = existsSync(profile) && readFileSync(profile, 'utf8') === 'live'
  let store = openStore(live ? 'live' : 'demo', root)
  await leases(store).recoverLocal()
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
  // 앱 창은 자신의 화면 파일과 미리 보기 주소만 불러온다. 제공사 통신은 이 세션을 쓰지 않는다.
  const assets = join(__dirname, '../renderer')
  win.webContents.session.webRequest.onBeforeRequest((details, respond) =>
    respond({ cancel: !allowRequest(details.url, assets) })
  )
  win.webContents.session.protocol.handle(scheme, (request) => {
    try {
      const target = parsePreviewUrl(request.url.replace(/\/$/, ''))
      if (!target) throw new Error('deny')
      const preview = previews(store, owner(store, target.id))
      if (target.kind === 'mock') {
        const { body, headers } = mockResponse(preview.mock(target.id))
        return new Response(body, { headers })
      }
      const { body, type } = preview.capture(target.id)
      return new Response(new Uint8Array(body), {
        headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }
      })
    } catch {
      return new Response('', { status: 404 })
    }
  })
  const notify = () => {
    if (!win.isDestroyed() && win.webContents.getURL() === page) win.webContents.send('codemoru:changed')
  }
  function openChats() {
    return controller(store, notify, (provider, route, key) => {
      if (provider === 'codex') return createCodexAdapter(codexTransport(store.directory, route), route, key)
      if (provider === 'claude') return createClaudeAdapter(claudeTransport(store.directory), route, key)
      throw new Error('blocked')
    })
  }
  let chats = openChats()
  let switching = false
  let login: ReturnType<typeof codexTransport> | undefined
  ipcMain.handle('codemoru:chat', async (event, input: ChatRequest): Promise<ChatResult> => {
    try {
      if (!trustedFrame(event, win.webContents, page) || switching) throw new Error('deny')
      if (input.kind === 'loginCodex') {
        if (login || store.mode !== 'live' || input.mode !== 'live') throw new Error('blocked')
        login = codexTransport(store.directory, 'subscription')
        try {
          await loginCodex(login, (url) => shell.openExternal(url))
        } finally {
          login = undefined
        }
        return {
          ok: true,
          data: await chats.request({ ...input, kind: 'probe', provider: 'codex', route: 'subscription' })
        }
      }
      return { ok: true, data: await chats.request(input) }
    } catch {
      return { ok: false, recovery: '요청을 처리할 수 없습니다. 연결과 세션 상태를 확인하세요.' }
    }
  })
  // 배치 저장은 다른 요청과 겹쳐도 거절하지 않도록 따로 받는다. 화면 조작마다 조용히 불린다.
  ipcMain.handle('codemoru:layout', (event, input: LayoutRequest): Layout | null => {
    try {
      if (!trustedFrame(event, win.webContents, page) || switching || input?.mode !== store.mode) return null
      const board = layouts(store)
      if (input.kind === 'save') {
        board.saveLayout(input.spaceId, input.layout)
        return null
      }
      return input.kind === 'restore' ? board.restoreLayout(input.spaceId, input.bounds) : null
    } catch {
      return null
    }
  })
  let busy = false
  ipcMain.handle(
    'codemoru:studio',
    async (event, input: Parameters<StudioBridge['request']>[0]): ReturnType<StudioBridge['request']> => {
      if (!trustedFrame(event, win.webContents, page) || input?.mode !== store.mode || busy)
        return { ok: false, recovery: recovery.busy }
      busy = true
      try {
        return { ok: true, data: await studio(store, win, input.spaceId, input, chats) }
      } catch (e) {
        const code = e instanceof Error ? e.message : ''
        return {
          ok: false,
          recovery: Object.hasOwn(recovery, code) ? recovery[code] : '입력 내용과 경로를 확인하세요.'
        }
      } finally {
        busy = false
      }
    }
  )
  ipcMain.handle('codemoru', async (event, command: Command): Promise<Result> => {
    if (!trustedRequest(event, win.webContents, page, command?.kind)) {
      return { ok: false, code: 'denied', recovery: '앱을 다시 열어 주세요.' }
    }
    if (busy) return { ok: false, code: 'busy', recovery: '진행 중인 작업이 끝나면 다시 시도하세요.' }
    busy = true
    try {
      if (command.kind === 'switchMode') {
        if (command.mode !== 'live' && command.mode !== 'demo') throw new Error()
        if (chats.busy() || login) throw new Error('busy')
        switching = true
        const next = openStore(command.mode, root)
        await leases(next).recoverLocal()
        writeFileSync(profile, command.mode)
        chats.close()
        store.close()
        store = next
        chats = openChats()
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
        case 'archive':
          if (chats.activeIn(command.spaceId)) throw new Error('busy')
          await actions(store).archive(command.spaceId, command.archived)
          break
        case 'detach':
          await actions(store).detach(command.spaceId)
          break
        case 'removeWorktree':
        case 'deleteBranch': {
          const view = await api.workspace()
          const space = view.spaces.find((s) => s.id === view.spaceId)
          if (!space || space.id !== command.spaceId || store.mode !== 'live') throw new Error('deny')
          const removing = command.kind === 'removeWorktree'
          const target = removing
            ? view.worktrees.find((t) => t.id === command.worktreeId && t.managed)?.path
            : space.branch
          if (!target || (removing ? space.worktreeId !== command.worktreeId : target !== command.branch))
            throw new Error('changed')
          const operation = removing ? '워크트리 제거' : '브랜치 삭제'
          const confirmation = await dialog.showMessageBox(win, {
            type: 'warning',
            message: operation + '를 진행할까요?',
            detail:
              target +
              '\n' +
              (removing
                ? '이 폴더의 파일을 제거합니다. 브랜치는 남습니다.'
                : '로컬 브랜치만 삭제합니다. 원격에는 영향을 주지 않습니다.'),
            buttons: ['취소', operation],
            defaultId: 0,
            cancelId: 0
          })
          if (confirmation.response === 1) {
            if (removing) await actions(store).remove(space.id, command.worktreeId)
            else await actions(store).deleteBranch(space.id, command.branch)
          }
          break
        }
        case 'createSpace':
          await provision(store).createSpace(command.input)
          break
        case 'attach':
          await provision(store).attach(command.spaceId, command.path)
          break
        case 'select':
          chats.suggestions.invalidate()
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
      switching = false
      busy = false
    }
  })
  win.on('close', (event) => {
    if (busy) event.preventDefault()
  })
  app.on('will-quit', () => {
    login?.close()
    chats.close()
    store.close()
  })
  await win.loadURL(page)
}
app.on('window-all-closed', () => app.quit())
if (app.requestSingleInstanceLock()) void app.whenReady().then(start)
else app.quit()
