import { expect, test } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { trustedRequest } from '../src/main/ipc'
import { tempDir } from './temp'

test('demoIsIsolated', async () => {
  const root = tempDir()
  const demo = openStore('demo', root)
  const live = openStore('live', root)
  expect(demo.path).not.toBe(live.path)
  expect(await demo.listProjects()).toMatchObject([{ name: 'Loopbox' }])
  expect(await live.listProjects()).toEqual([])
  demo.close()
  const reopened = openStore('demo', root)
  expect(await reopened.listProjects()).toHaveLength(1)
  reopened.close()
  live.close()
})

test('only the active main frame can invoke registered operations', () => {
  const frame = { url: 'file:///Loopbox/index.html' }
  const sender = { mainFrame: frame }
  const allowed = (source: object, target: object, channel: string) =>
    trustedRequest({ sender: source, senderFrame: target }, sender, frame.url, channel)
  expect(allowed(sender, frame, 'workspace')).toBe(true)
  expect(allowed(sender, frame, 'shell')).toBe(false)
  expect(allowed(sender, frame, '__proto__')).toBe(false)
  expect(allowed({}, frame, 'workspace')).toBe(false)
  expect(allowed(sender, { ...frame }, 'workspace')).toBe(false)
  expect(trustedRequest({ sender, senderFrame: frame }, sender, 'file:///other', 'workspace')).toBe(false)
})
