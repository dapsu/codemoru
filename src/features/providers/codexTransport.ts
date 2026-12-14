import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Packet, Rpc } from './codex'
import { authEnvironment } from '../billing/connection'
import type { Route } from '../../shared/contracts'

export function toolEnvironment() {
  const env = authEnvironment()
  env.PATH = [
    env.PATH,
    join(env.HOME, '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ].join(':')
  return env
}

export function codexTransport(directory: string, route: Route): Rpc {
  const cwd = join(directory, 'conversation')
  const home = join(directory, 'codex-' + route)
  for (const folder of [cwd, home]) mkdirSync(folder, { recursive: true, mode: 0o700 })
  const flags = [
    'apps',
    'shell_tool',
    'multi_agent',
    'multi_agent_v2',
    'hooks',
    'in_app_browser',
    'unified_exec'
  ]
  // macOS uses HOME to find the default Keychain. CODEX_HOME isolates the app profile.
  const env = toolEnvironment()
  env.CODEX_HOME = home
  if (route === 'api') env.HOME = home
  const child = spawn(
    'codex',
    [
      'app-server',
      '--stdio',
      '-c',
      'cli_auth_credentials_store="' + (route === 'api' ? 'ephemeral' : 'keyring') + '"',
      '-c',
      'web_search="disabled"',
      ...flags.flatMap((feature) => ['--disable', feature])
    ],
    { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] }
  )
  let closed = false,
    seq = 0
  const replies = new Map<number, { ok: (data: unknown) => void; fail: () => void }>()
  const packets: Packet[] = []
  let waiter: ((packet?: Packet) => void) | undefined
  function close() {
    if (closed) return
    closed = true
    for (const reply of replies.values()) reply.fail()
    replies.clear()
    waiter?.()
    child.stdin.end()
    if (child.exitCode === null) child.kill()
  }
  child.on('error', close).on('close', close)
  child.stdin.on('error', close)
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    if (closed) return
    try {
      const data = JSON.parse(line)
      if (data.method) {
        const packet = { ...data, params: data.params ?? {} }
        if (waiter) waiter(packet)
        else packets.push(packet)
      } else {
        const reply = replies.get(data.id)
        if (data.error) reply?.fail()
        else reply?.ok(data.result)
        replies.delete(data.id)
      }
    } catch {
      close()
    }
  })
  function write(message: unknown) {
    if (closed) throw new Error('closed')
    child.stdin.write(JSON.stringify(message) + '\n')
  }
  return {
    request<T>(method: string, params: unknown) {
      return new Promise<T>((resolve, reject) => {
        if (closed) return reject(new Error('closed'))
        const id = ++seq
        const timeout = setTimeout(close, method === 'turn/interrupt' ? 3000 : 45000)
        replies.set(id, {
          ok: (data) => {
            clearTimeout(timeout)
            resolve(data as T)
          },
          fail: () => {
            clearTimeout(timeout)
            reject(new Error('rpc'))
          }
        })
        write({ method, params, id })
      })
    },
    notify(method) {
      write({ method })
    },
    reply(id, result) {
      write({ id, result })
    },
    async next() {
      if (packets.length) return packets.shift()!
      if (closed) throw new Error('closed')
      return new Promise<Packet>((resolve, reject) => {
        const timeout = setTimeout(close, 300000)
        waiter = (packet) => {
          clearTimeout(timeout)
          waiter = undefined
          if (packet) resolve(packet)
          else reject(new Error('closed'))
        }
      })
    },
    close
  }
}
