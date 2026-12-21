import { reviews } from '../features/review/findings'
import { snapshot as scopes } from '../features/review/snapshot'
import { launcher, tasks } from '../features/implementation/tasks'
import { design } from '../features/design/evidence'
import { analysis } from '../features/analysis/collect'
import { classifyRequest } from '../features/agents/intent'
import { guidance } from '../features/runs/context'
import type { controller } from '../features/sessions/controller'
import { library } from '../features/agents/library'
import { basename } from 'node:path'
import { markdown, readMarkdown } from '../features/artifacts/markdown'
import { dialog, nativeImage, shell, type BrowserWindow } from 'electron'
import { diffRegions, previews } from '../features/preview/capture'
import type { Studio, StudioAction, Id } from '../shared/contracts'
import { versions } from '../features/artifacts/versions'
import type { Store } from './storage/open'

export async function studio(
  store: Store,
  win: BrowserWindow,
  spaceId: Id,
  action: StudioAction,
  chats: ReturnType<typeof controller>
): Promise<Studio> {
  const { runs, catalog } = chats
  const row = store.db
    .prepare('SELECT archived FROM spaces WHERE id=? AND id=(SELECT spaceId FROM selection)')
    .get(spaceId)
  if (!row || (row.archived && !['list', 'openAttachment', 'openSource', 'implementation', 'review', 'preview', 'compareFrames', 'diff'].includes(action.kind))) throw new Error('deny')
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
    analysis: analysis(store, spaceId).view(),
    design: design(store, spaceId).view(),
    runs: runs.list(spaceId)
  })
  let saved: Id | undefined
  const frames = () =>
    previews(store, spaceId, { measure: (path) => nativeImage.createFromPath(path).getSize() })
  const board = () => tasks(store, spaceId, { launch: launcher(chats, store.mode === 'demo') })
  switch (action.kind) {
    case 'connectSkills': {
      if (store.mode !== 'live') throw new Error('deny')
      const choice = await dialog.showOpenDialog(win, {
        title: 'Superpowers 설치 루트 선택',
        properties: ['openDirectory']
      })
      if (!choice.canceled) catalog.connect(choice.filePaths[0])
      break
    }
    case 'listSkills':
      return { ...snapshot(), skills: await catalog.listSkills(action.provider, action.route, action.model) }
    case 'propose':
      if (action.input.spaceId !== spaceId) throw new Error('deny')
      return { ...snapshot(), proposal: await chats.suggestions.propose(action.input) }
    case 'reviseProposal':
      if (action.plan.spaceId !== spaceId) throw new Error('deny')
      return { ...snapshot(), proposal: chats.suggestions.revise(action.id, action.revision, action.plan) }
    case 'cancelProposal':
      if (chats.suggestions.get(action.id, action.revision).plan.spaceId !== spaceId) throw new Error('deny')
      chats.suggestions.cancel(action.id, action.revision)
      break
    case 'list':
      break
    case 'saveGuidance':
      guidance(store, spaceId).save(action.guidance)
      break
    case 'planProposal': {
      if (action.plan.spaceId !== spaceId) throw new Error('deny')
      const proposal = chats.suggestions.stage(
        action.plan,
        action.text,
        classifyRequest(action.text, action.plan.stage)
      )
      return { ...snapshot(), proposal }
    }
    case 'confirmRun':
      saved = await chats.confirmRun(action.id, action.revision, { ...action.consent, spaceId })
      break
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
    case 'roleDefault':
      library(store).setDefault(action.settings)
      break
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
    case 'saveSource':
      analysis(store, spaceId).saveSource(action.input, action.id)
      break
    case 'openSource':
      // 사용자의 기본 브라우저로 넘길 뿐 앱은 내용을 가져오거나 확인 처리하지 않는다
      await shell.openExternal(analysis(store, spaceId).link(action.id))
      break
    case 'addQuestion':
      analysis(store, spaceId).addQuestion(action.text)
      break
    case 'answerQuestion':
      saved = analysis(store, spaceId).answer(action.id, action.text)
      break
    case 'saveAnalysis':
      saved = analysis(store, spaceId).save(action.draft, action.decisions)
      break
    case 'saveEvidence':
      design(store, spaceId).saveEvidence(action.input, action.id)
      break
    case 'saveChange':
      design(store, spaceId).saveChange(action.input, action.id)
      break
    case 'saveDesign':
      saved = design(store, spaceId).save(action.draft, action.refs)
      break
    case 'implementation':
      return { ...snapshot(), implementation: await board().view() }
    case 'linkTask':
      board().link(action.id, action.depends)
      return { ...snapshot(), implementation: await board().view() }
    case 'executeTask': {
      const taskResult = await board().executeTask(action.id, action.inputVersion, action.method, action.assistant)
      return { ...snapshot(), implementation: await board().view(), taskResult }
    }
    case 'recordCheck':
      await board().recordCheck(action.executionId, action.input)
      return { ...snapshot(), implementation: await board().view() }
    case 'review':
      return { ...snapshot(), review: await reviews(store, spaceId).view(action) }
    case 'startReview':
      await reviews(store, spaceId).start(action.baseRef, action.untracked)
      return { ...snapshot(), review: await reviews(store, spaceId).view() }
    case 'saveFinding':
      reviews(store, spaceId).saveFinding(action.reviewId, action.input, action.id)
      return { ...snapshot(), review: await reviews(store, spaceId).view() }
    case 'excludeFinding':
      reviews(store, spaceId).exclude(action.id, action.reason)
      return { ...snapshot(), review: await reviews(store, spaceId).view() }
    case 'requestFix':
      reviews(store, spaceId).requestFix(action.id)
      return { ...snapshot(), review: await reviews(store, spaceId).view() }
    case 'resolveFinding':
      reviews(store, spaceId).resolve(action.id)
      return { ...snapshot(), review: await reviews(store, spaceId).view() }
    case 'saveReviewReport':
      saved = reviews(store, spaceId).saveReport(action.reviewId)
      return { ...snapshot(), saved, review: await reviews(store, spaceId).view() }
    case 'diff':
      return { ...snapshot(), diff: await scopes(store).patch(spaceId, action.baseRef, action.file) }
    case 'preview':
      return { ...snapshot(), preview: frames().view() }
    case 'addMock':
      frames().addMock(action.versionId, action.label)
      return { ...snapshot(), preview: frames().view() }
    case 'addCapture': {
      const choice = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        title: '실제 화면 캡처 선택',
        filters: [{ name: '이미지', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      })
      if (!choice.canceled) frames().addCapture(choice.filePaths[0], action.input)
      return { ...snapshot(), preview: frames().view() }
    }
    case 'compareFrames': {
      const verdict = frames().verdict(action.left, action.right)
      const comparison = { verdict, reason: '', cells: [], ratio: 0 } as NonNullable<Studio['comparison']>
      if (verdict === 'draft') comparison.reason = '시안은 실제 화면이 아닙니다. 구현 결과의 검증으로 쓰지 마세요.'
      else if (verdict === 'unverified')
        comparison.reason = '뷰포트, 브라우저, 테스트 데이터, 로그인 상태가 모두 같은 실제 캡처 둘이 필요합니다.'
      else {
        // 변경 영역은 같은 조건, 같은 크기의 실제 캡처 둘에서만 계산한다
        const [a, b] = [action.left, action.right].map((id) =>
          nativeImage.createFromPath(frames().capture(id).path)
        )
        const size = a.getSize(),
          other = b.getSize()
        if (!size.width || size.width !== other.width || size.height !== other.height) {
          comparison.verdict = 'unverified'
          comparison.reason = '두 캡처의 크기가 달라 같은 조건으로 볼 수 없습니다.'
        } else Object.assign(comparison, diffRegions(a.toBitmap(), b.toBitmap(), size.width, size.height))
      }
      return { ...snapshot(), preview: frames().view(), comparison }
    }
    case 'addFeedback':
      if (action.sessionId && runs.locked(action.sessionId)) throw new Error('busy')
      frames().addFeedback(action.frameId, action.text, action.sessionId)
      if (action.sessionId) chats.suggestions.invalidate(action.sessionId)
      return { ...snapshot(), preview: frames().view() }
    case 'openAttachment': {
      if (await shell.openPath(docs.file(spaceId, action.id))) throw new Error('unavailable')
      break
    }
    default:
      throw new Error('deny')
  }
  return { ...snapshot(), saved }
}
