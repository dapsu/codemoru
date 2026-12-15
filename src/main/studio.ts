import { dialog, shell, type BrowserWindow } from 'electron'
import type { Studio, StudioAction, Id } from '../shared/contracts'
import { versions } from '../features/artifacts/versions'
import type { Store } from './storage/open'

export async function studio(
  store: Store,
  win: BrowserWindow,
  spaceId: Id,
  action: StudioAction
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
    versions: docs.list(spaceId)
  })
  let saved: Id | undefined
  switch (action.kind) {
    case 'list':
      break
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
