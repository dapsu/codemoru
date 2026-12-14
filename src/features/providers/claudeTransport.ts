import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelOption } from '../../shared/contracts'
import { toolEnvironment } from './codexTransport'
import { subscriptionLogin, type ClaudeTransport } from './claude'

const run = promisify(execFile)
const flags = [
  '--safe-mode',
  '--restricted',
  '--strict-mcp-config',
  '--tools',
  '',
  '--permission-mode',
  'dontAsk',
  '--disable-slash-commands',
  '--setting-sources',
  ''
]
export function claudeTransport(directory: string): ClaudeTransport {
  const cwd = join(directory, 'conversation')
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const abortController = new AbortController()
  const options = { cwd, env: toolEnvironment(), signal: abortController.signal }
  async function* stream(args: string[], input: string, timeout?: number) {
    const child = spawn(
      'claude',
      [...flags, '--print', '--output-format', 'stream-json', '--verbose', ...args],
      { ...options, timeout, stdio: ['pipe', 'pipe', 'ignore'] }
    )
    const lines = createInterface({ input: child.stdout })
    child.on('error', () => lines.close())
    child.stdin.on('error', () => lines.close())
    child.stdin.end(input)
    try {
      for await (const line of lines) if (line.trim()) yield JSON.parse(line)
    } finally {
      lines.close()
      if (child.exitCode === null) child.kill()
    }
  }
  return {
    // Only the control handshake, never a user prompt or a persisted session.
    async models() {
      const request = { type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }
      for await (const message of stream(
        ['--input-format', 'stream-json', '--no-session-persistence'],
        JSON.stringify(request) + '\n',
        15000
      )) {
        if (message.type !== 'control_response' || message.response?.request_id !== request.request_id)
          continue
        const rows = message.response.response?.models
        if (message.response.subtype !== 'success' || !Array.isArray(rows)) break
        const models: ModelOption[] = []
        for (const row of rows) {
          if (
            typeof row?.value !== 'string' ||
            row.value === 'default' ||
            !/^[a-zA-Z0-9_.:-]{1,120}$/.test(row.value) ||
            models.some((m) => m.value === row.value)
          )
            continue
          models.push({
            value: row.value,
            displayName:
              typeof row.displayName === 'string' && row.displayName.trim() ? row.displayName : row.value
          })
        }
        return models
      }
      throw new Error('models')
    },
    async status() {
      const { stdout } = await run('claude', [...flags, 'auth', 'status', '--json'], {
        ...options,
        timeout: 15000
      })
      return subscriptionLogin(JSON.parse(stdout))
    },
    async hasSession(id) {
      const { getSessionInfo } = await import('@anthropic-ai/claude-agent-sdk')
      return !!(await getSessionInfo(id, { dir: cwd }))
    },
    async *cli({ text, model, session }) {
      const args = ['--include-partial-messages']
      if (model) args.push('--model', model)
      if (session.thread) args.push('--resume', session.thread)
      yield* stream(args, text)
    },
    async *sdk({ text, model, session }, key) {
      const { query } = await import('@anthropic-ai/claude-agent-sdk')
      yield* query({
        prompt: text,
        options: {
          cwd,
          env: { ...options.env, ANTHROPIC_API_KEY: key },
          settingSources: [],
          strictMcpConfig: true,
          tools: [],
          permissionMode: 'dontAsk',
          extraArgs: { bare: null, 'disable-slash-commands': null },
          includePartialMessages: true,
          abortController,
          model: model || undefined,
          resume: session.thread ?? undefined
        }
      })
    },
    close() {
      abortController.abort()
    }
  }
}
