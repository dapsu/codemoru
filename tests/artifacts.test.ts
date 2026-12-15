import { expect, test } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openStore } from '../src/main/storage/open'
import { versions } from '../src/features/artifacts/versions'
import { actions } from '../src/features/access/policy'
import { tempDir } from './temp'

test('approvalStaysOnVersion', () => {
  const store = openStore('demo', tempDir())
  const a = versions(store)
  const doc = a.createDocument('filter', '장르', { kind: 'decision' })
  const first = a.latest(doc)
  a.approve(first.id)
  const result = a.createDocument('stats', '검사 결과', {
    kind: 'check',
    basis: 'Loopbox A',
    refs: [first.id]
  })
  a.revise(doc, '아티스트')
  const v1 = a.get(first.id),
    v2 = a.latest(doc),
    dependent = a.latest(result)
  expect(v1.approved).toBe(true)
  expect(v2.approved).toBe(false)
  expect(dependent.stale).toBe(true)
  expect(dependent.basis).toBe('Loopbox A')
  expect(a.get(a.restore(first.id))).toMatchObject({ body: '장르', number: 3, approved: false })
  expect(a.get(v2.id).body).toBe('아티스트')
  expect(() => a.revise(doc, '오류', { refs: ['unknown'] })).toThrow()
  expect(a.latest(doc).number).toBe(3)
  store.close()
})
test('attachment and approval survive detach and restart', async () => {
  const root = tempDir()
  const store = openStore('demo', root)
  store.db.exec("UPDATE spaces SET worktreeId='sample' WHERE id='filter'")
  const a = versions(store)
  const id = a.latest(a.createDocument('filter', '원본')).id
  const source = join(root, 'Loopbox.txt')
  writeFileSync(source, '원본')
  const file = a.attach(id, source)
  writeFileSync(source, '변경')
  a.approve(id)
  await actions(store).detach('filter')
  store.close()
  const reopened = openStore('demo', root)
  expect(versions(reopened).get(id).approved).toBe(true)
  expect(readFileSync(versions(reopened).file('filter', file), 'utf8')).toBe('원본')
  expect(() => versions(reopened).file('stats', file)).toThrow()
  reopened.close()
})
test('approved attachment sets cannot be changed later', () => {
  const root = tempDir(),
    store = openStore('demo', root)
  const docs = versions(store)
  const doc = docs.createDocument('filter', '첨부')
  const v = docs.latest(doc)
  const path = join(root, 'Loopbox.txt')
  writeFileSync(path, '원본')
  docs.approve(v.id)
  expect(() => docs.attach(v.id, path)).toThrow()
  expect(docs.get(v.id).files).toHaveLength(0)
  store.close()
})
