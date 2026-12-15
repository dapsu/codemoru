import { guidance } from '../features/runs/context'
import type { scheduler } from '../features/runs/scheduler'
import { library } from '../features/agents/library'
import { basename } from 'node:path'
import { markdown, readMarkdown } from '../features/artifacts/markdown'
import { dialog, shell, type BrowserWindow } from 'electron'
import type { Studio, StudioAction, Id } from '../shared/contracts'
import { versions } from '../features/artifacts/versions'
import type { Store } from './storage/open'

export async function studio(
  store: Store,
  win: BrowserWindow,
  spaceId: Id,
  action: StudioAction,
  runs: ReturnType<typeof scheduler>
): Promise<Studio> {
  const row = store.db
    .prepare('SELECT archived FROM spaces WHERE id=? AND id=(SELECT spaceId FROM selection)')
    .get(spaceId)
  if (!row || (row.archived && !['list', 'openAttachment'].includes(action.kind))) throw new Error('deny')
  const docs = versions(store)
  function own(id: Id) {
    const v = docs.get(id)
    if (v.spaceId !== spaceId) throw new Error('deny')
    return v
  }
  const snapshot = () => ({
    library: library(store).list(),
    versions: docs.list(spaceId),
    guidance: guidance(store, spaceId).list(),
    runs: runs.list(spaceId)
  })
  let saved: Id | undefined
  switch (action.kind) {
    case 'list':
      break
    case 'saveGuidance':
      guidance(store, spaceId).save(action.guidance)
      break
    case 'startRun': {
      if (action.plan.spaceId !== spaceId) throw new Error('deny')
      await runs.startRun(action.plan)
      break
    }
    case 'redirect': {
      if (runs.find(action.id).run.plan.spaceId !== spaceId) throw new Error('deny')
      runs.redirect(action.id, action.text)
      break
    }
    case 'cancelRun': {
      if (runs.get(action.id).plan.spaceId !== spaceId) throw new Error('deny')
      runs.cancel(action.id)
      break
    }
    case 'createRole':
      library(store).create(action.name, action.instructions, action.tools)
      break
    case 'savePreset':
      library(store).save(action.name, action.choices)
      break
    case 'markdown': {
      const sync = markdown(store, spaceId)
      const info = action.folder ? sync.configure(action.folder) : sync.info()
      if (action.name) info.preview = sync.preview(action.name, action.docId)
      return { ...snapshot(), markdown: info }
    }
    case 'sync': {
      const id = await markdown(store, spaceId).apply(action.preview, action.action, action.merged)
      saved = docs.latest(id).id
      break
    }
    case 'importFile': {
      if (store.mode !== 'live') throw new Error('deny')
      const choice = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      })
      if (!choice.canceled) {
        const path = choice.filePaths[0]
        saved = docs.latest(
          docs.createDocument(spaceId, readMarkdown(path), { title: basename(path).slice(0, -3) })
        ).id
      }
      break
    }
    case 'save': {
      const { previous, input } = action
      if (previous) {
        const v = own(previous)
        if (docs.latest(v.docId).id !== previous) throw new Error('changed')
        saved = docs.revise(v.docId, input.body, input)
      } else saved = docs.latest(docs.createDocument(spaceId, input.body, input)).id
      break
    }
    case 'approve':
      own(action.id)
      docs.approve(action.id)
      break
    case 'restore':
      own(action.id)
      saved = docs.restore(action.id)
      break
    case 'attach': {
      own(action.id)
      const choice = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        title: '첨부 원본 복사',
        filters: [{ name: '문서 및 이미지', extensions: ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'md', 'txt'] }]
      })
      if (!choice.canceled) docs.attach(action.id, choice.filePaths[0])
      break
    }
    case 'openAttachment': {
      if (await shell.openPath(docs.file(spaceId, action.id))) throw new Error('unavailable')
      break
    }
    default:
      throw new Error('deny')
  }
  return { ...snapshot(), saved }
}
