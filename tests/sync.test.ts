import { test, expect } from 'vitest'
import {
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
  unlinkSync,
  renameSync,
  readdirSync
} from 'node:fs'
import { join } from 'node:path'
import { tempDir, loopbox } from './temp'
import { openStore } from '../src/main/storage/open'
import { catalog } from '../src/features/projects/catalog'
import { provision } from '../src/features/worktrees/provision'
import { versions } from '../src/features/artifacts/versions'
import { compareSync, markdown } from '../src/features/artifacts/markdown'

async function setup() {
  const store = openStore('live', tempDir()),
    root = loopbox()
  const projectId = await catalog(store).registerProject(root)
  const space = await provision(store).createSpace({ mode: 'attach', path: root, topic: '필터', projectId })
  const dir = join(root, '.docs'),
    name = '[library]filter.md'
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(file, 'a')
  const sync = markdown(store, space)
  const docs = versions(store)
  const doc = await sync.apply(sync.preview(name), 'import')
  return { store, dir, name, file, sync, docs, doc }
}
test('preserveBoth', async () => {
  expect(compareSync('a', 'b', 'c')).toBe('conflict')
  expect(compareSync('a', 'b', null)).toBe('missing')
  expect(compareSync('a', 'a', 'c')).toBe('import')
  expect(compareSync('a', 'b', 'a')).toBe('export')
  expect(compareSync('a', 'b', 'b')).toBe('same')
  const { store, file, name, dir, sync, docs, doc } = await setup()
  docs.revise(doc, 'b')
  writeFileSync(file, 'c')
  const conflict = sync.preview(name, doc)
  await expect(sync.apply(conflict, 'export')).rejects.toThrow()
  const writes = Number(readFileSync(file, 'utf8') !== 'c') + Number(docs.latest(doc).body !== 'b')
  expect(writes).toBe(0)
  await sync.apply(conflict, 'copy')
  expect(readdirSync(dir)).toContain('[library]filter-copy.md')
  expect(readFileSync(file, 'utf8')).toBe('c')
  await sync.apply(sync.preview(name, doc), 'merge', 'b+c')
  expect(readFileSync(file, 'utf8')).toBe('b+c')
  expect(docs.latest(doc).body).toBe('b+c')
  expect(sync.preview(name, doc).state).toBe('same')
  store.close()
})
test('rechecks hashes, missing file and symlink escape before writing', async () => {
  const { store, file, name, dir, sync, docs, doc } = await setup()
  docs.revise(doc, 'new')
  const old = sync.preview(name, doc)
  writeFileSync(file, 'other')
  await expect(sync.apply(old, 'export')).rejects.toThrow('changed')
  expect(readFileSync(file, 'utf8')).toBe('other')
  unlinkSync(file)
  await expect(sync.apply(old, 'export')).rejects.toThrow()
  expect(sync.preview(name, doc).state).toBe('missing')
  expect(() => sync.preview('../bad.md', doc)).toThrow()
  expect(() => sync.preview('.env.md', doc)).toThrow()
  symlinkSync(join(tempDir(), 'new'), file)
  expect(() => sync.preview(name, doc)).toThrow()
  renameSync(dir, dir + '-old')
  symlinkSync(tempDir(), dir)
  await expect(sync.apply(old, 'export')).rejects.toThrow()
  expect(docs.latest(doc).body).toBe('new')
  store.close()
})
test('a Markdown export must be readable again even with multibyte text', async () => {
  const { store, file, name, sync, docs, doc } = await setup()
  docs.revise(doc, '한'.repeat(340000))
  await expect(sync.apply(sync.preview(name, doc), 'export')).rejects.toThrow('length')
  expect(readFileSync(file, 'utf8')).toBe('a')
  store.close()
})
