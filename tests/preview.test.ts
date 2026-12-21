import { expect, test } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openStore } from '../src/main/storage/open'
import { versions } from '../src/features/artifacts/versions'
import { sessions } from '../src/features/sessions/events'
import { compareFrames, diffRegions, previews } from '../src/features/preview/capture'
import { allowRequest, frameUrl, mockResponse, parsePreviewUrl } from '../src/features/preview/isolated'
import type { Frame } from '../src/shared/contracts'
import { tempDir } from './temp'

const conditions = { viewport: '1280x800', browser: 'Chrome 140', data: 'Loopbox 예시', login: '로그인 안 함' }
const actual: Frame = {
  id: 'a',
  spaceId: 'filter',
  kind: 'actual',
  label: '현재 화면',
  versionId: null,
  captured: true,
  width: 1280,
  height: 800,
  createdAt: '2026-12-21T00:00:00.000Z',
  ...conditions
}

test('neverPassDraftAsActual', () => {
  const mock: Frame = { ...actual, id: 'm', kind: 'mock', versionId: 'v1' }
  const differentLogin: Frame = { ...actual, id: 'b', login: '관리자' }
  expect(compareFrames(actual, mock)).toBe('draft')
  expect(compareFrames(mock, actual)).toBe('draft')
  expect(compareFrames(mock, mock)).toBe('draft')
  expect(compareFrames(actual, differentLogin)).toBe('unverified')
  expect(compareFrames(actual, { ...actual, id: 'c' })).toBe('comparable')
  for (const key of ['viewport', 'browser', 'data'] as const)
    expect(compareFrames(actual, { ...actual, id: 'd', [key]: '다름' })).toBe('unverified')
  // 캡처가 없거나 조건을 적지 않은 화면은 같다고 보지 않는다
  expect(compareFrames(actual, { ...actual, id: 'e', captured: false })).toBe('unverified')
  expect(compareFrames({ ...actual, data: '' }, { ...actual, id: 'f', data: '' })).toBe('unverified')
  expect(compareFrames(actual, undefined)).toBe('unverified')
})

test('changed regions are found per cell and only for equal sizes', () => {
  const pixels = (width: number, height: number) => new Uint8Array(width * height * 4)
  const a = pixels(32, 32),
    b = pixels(32, 32)
  expect(diffRegions(a, b, 32, 32)).toEqual({ ratio: 0, cells: [] })
  b[(17 * 32 + 20) * 4] = 255
  expect(diffRegions(a, b, 32, 32)).toEqual({ ratio: 0.25, cells: [{ x: 16, y: 16, width: 16, height: 16 }] })
  expect(() => diffRegions(a, pixels(16, 16), 32, 32)).toThrow()
})

test('captures and mocks stay in their space and feedback goes to a draft, never a send', () => {
  const root = tempDir()
  const store = openStore('demo', root)
  const docs = versions(store)
  const html = '<button onclick="document.title=1">재즈</button>'
  const version = docs.latest(docs.createDocument('filter', html, { title: '필터 시안' })).id
  const p = previews(store, 'filter', { measure: () => ({ width: 1280, height: 800 }) })
  const mock = p.addMock(version, '장르 탭 시안')
  expect(p.mock(mock)).toBe(html)
  expect(() => p.addMock('unknown', '없음')).toThrow()
  expect(() => previews(store, 'stats').addMock(version, '다른 스페이스')).toThrow()

  const png = join(root, 'now.png')
  writeFileSync(png, 'png-bytes')
  const first = p.addCapture(png, { label: '현재', ...conditions })
  writeFileSync(png, 'changed')
  const second = p.addCapture(png, { label: '구현 후', ...conditions })
  const other = p.addCapture(png, { label: '관리자', ...conditions, login: '관리자' })
  expect(p.capture(first).body.toString()).toBe('png-bytes')
  expect(p.capture(first).type).toBe('image/png')
  expect(() => p.addCapture(png, { label: '조건 없음', ...conditions, browser: ' ' })).toThrow()
  expect(() => p.addCapture(join(root, 'workspace.sqlite'), { label: 'x', ...conditions })).toThrow()
  writeFileSync(join(root, 'page.html'), '<p>')
  expect(() => p.addCapture(join(root, 'page.html'), { label: 'x', ...conditions })).toThrow()
  expect(() => p.mock(first)).toThrow()
  expect(() => p.capture(mock)).toThrow()

  const view = p.view()
  expect(view.frames.map((f) => [f.kind, f.captured])).toEqual([
    ['mock', false],
    ['actual', true],
    ['actual', true],
    ['actual', true]
  ])
  expect(p.verdict(first, second)).toBe('comparable')
  expect(p.verdict(first, other)).toBe('unverified')
  expect(p.verdict(mock, second)).toBe('draft')
  expect(() => previews(store, 'stats').verdict(first, second)).toThrow()
  expect(previews(store, 'stats').view().frames).toEqual([])

  // 피드백은 시안 버전에 묶이고, 고른 세션의 초안에만 더해진다
  const repo = sessions(store)
  const session = repo.create('filter', 'codex', '시안 검토')
  repo.draft(session.id, '기존 초안', 'Loopbox')
  const elsewhere = repo.create('stats', 'codex', '다른 스페이스')
  p.addFeedback(mock, '탭 간격을 넓혀 주세요', session.id)
  p.addFeedback(mock, '기록만')
  expect(() => p.addFeedback(first, '실제 화면에는 남기지 않는다')).toThrow()
  expect(() => p.addFeedback(mock, '다른 스페이스', elsewhere.id)).toThrow()
  expect(() => p.addFeedback(mock, ' ')).toThrow()
  const after = repo.get(session.id)
  expect(after.draft).toBe('기존 초안\n\n[시안 피드백 · 장르 탭 시안 · 필터 시안 v1]\n탭 간격을 넓혀 주세요')
  expect(after.model).toBe('Loopbox')
  expect(repo.restore('filter').find((s) => s.id === session.id)?.events).toEqual([])
  expect(p.view().feedback.map((f) => [f.versionId, f.sessionId, f.text])).toEqual([
    [version, session.id, '탭 간격을 넓혀 주세요'],
    [version, null, '기록만']
  ])
  expect(existsSync(join(root, 'demo', 'previews'))).toBe(true)
  store.close()
})

test('a mock is served sandboxed without network and only app assets may load', () => {
  const { headers } = mockResponse('<p>시안</p>')
  const policy = headers['content-security-policy']
  expect(policy).toContain("default-src 'none'")
  expect(policy).toMatch(/sandbox allow-scripts(;|$)/)
  for (const allowance of ['allow-same-origin', 'allow-popups', 'allow-forms', 'allow-top-navigation', 'http', 'connect-src'])
    expect(policy).not.toContain(allowance)
  expect(headers['content-type']).toBe('text/html; charset=utf-8')
  expect(headers['x-content-type-options']).toBe('nosniff')

  expect(parsePreviewUrl(frameUrl('mock', 'abc-1'))).toEqual({ kind: 'mock', id: 'abc-1' })
  expect(parsePreviewUrl(frameUrl('capture', 'abc-1'))).toEqual({ kind: 'capture', id: 'abc-1' })
  for (const url of ['codemoru-preview://file/abc', 'codemoru-preview://mock/../x', 'https://mock/abc', 'nonsense'])
    expect(parsePreviewUrl(url)).toBeNull()

  const app = '/Applications/CodeMoru/out/renderer'
  expect(allowRequest('file://' + app + '/index.html', app)).toBe(true)
  expect(allowRequest('file://' + app + '/assets/index-abc.js', app)).toBe(true)
  expect(allowRequest(frameUrl('mock', 'abc'), app)).toBe(true)
  for (const url of [
    'https://loopbox.example/track',
    'http://localhost:5173/',
    'ws://localhost:5173/',
    'file:///etc/hosts',
    'file://' + app + '/../../secret.txt',
    'file://' + app + '-other/index.html',
    'not a url'
  ])
    expect(allowRequest(url, app)).toBe(false)
})
