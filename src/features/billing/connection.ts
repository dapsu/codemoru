import type { Store } from '../../main/storage/open'
import type { BillingAction, ConnectionInfo, Provider, Route } from '../../shared/contracts'
import { keychain, type Vault } from './keychain'

export interface ConnectionInput {
  provider: Provider
  selected: Route
  supported: boolean
  authenticated: boolean
  enabled: boolean
  acknowledged: boolean
  hasKey: boolean
}
export function resolveConnection(input: ConnectionInput) {
  if (input.selected === 'subscription' && input.supported && input.authenticated) return 'subscription'
  if (input.selected === 'api' && input.enabled && input.acknowledged && input.hasKey) return 'api'
  return 'blocked'
}
export function authEnvironment(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const clean: Record<string, string> = {}
  for (const name of ['PATH', 'HOME', 'LANG', 'TMPDIR', 'USER', 'SHELL'])
    if (env[name]) clean[name] = env[name]!
  return clean
}
export function billing(store: Store, vault: Vault = keychain) {
  const keys = new Map<Provider, string>()
  const enabled = new Set<Provider>()
  const probes = new Map<
    Provider,
    Pick<ConnectionInfo, 'models' | 'skills' | 'note' | 'skillLookup' | 'subscriptionConnected'>
  >()
  function check(p: Provider) {
    if (!['codex', 'claude'].includes(p) || store.mode !== 'live') throw new Error('blocked')
  }
  function saved(p: Provider) {
    return !!store.db.prepare('SELECT 1 FROM saved_connections WHERE provider=?').get(p)
  }
  function info(p: Provider): ConnectionInfo {
    return {
      checked: probes.has(p),
      subscriptionConnected: false,
      enabled: enabled.has(p),
      saved: saved(p),
      ready: keys.has(p),
      models: [],
      skills: [],
      note: '연결 미확인',
      ...probes.get(p)
    }
  }
  async function update(p: Provider, change: BillingAction) {
    check(p)
    if (change.kind === 'disable' || change.kind === 'forget') {
      enabled.delete(p)
      keys.delete(p)
      if (change.kind === 'forget') {
        await vault.remove(p)
        store.db.prepare('DELETE FROM saved_connections WHERE provider=?').run(p)
      }
      return
    }
    if (change.acknowledged !== true) throw new Error('blocked')
    const secret =
      change.kind === 'unlock' && saved(p)
        ? await vault.read(p)
        : change.kind === 'enable'
          ? change.key.trim()
          : null
    if (!secret || secret.length < 8 || secret.length > 4096 || /\s/.test(secret)) throw new Error('keychain')
    if (change.kind === 'enable' && change.save === true) {
      await vault.write(p, secret)
      store.db.prepare('INSERT OR IGNORE INTO saved_connections VALUES(?)').run(p)
    }
    keys.set(p, secret)
    enabled.add(p)
  }
  function key(p: Provider, route: Route) {
    check(p)
    if (route === 'subscription') return undefined
    if (
      resolveConnection({
        provider: p,
        selected: route,
        enabled: enabled.has(p),
        acknowledged: enabled.has(p),
        hasKey: keys.has(p),
        supported: false,
        authenticated: false
      }) !== 'api'
    )
      throw new Error('blocked')
    return keys.get(p)
  }
  function redact(text: string) {
    for (const secret of keys.values()) text = text.replaceAll(secret, '[비공개]')
    return text.replace(/sk-[\w-]{12,}/g, '[비공개]')
  }
  // Hold a possible key prefix across token boundaries before writing any delta.
  function streamFilter() {
    let pending = ''
    return (text?: string) => {
      let value = pending + (text ?? '')
      pending = ''
      if (text !== undefined) {
        for (const secret of keys.values()) value = value.replaceAll(secret, '[비공개]')
        const prefix = value.match(/(?:s|sk|sk-[\w-]*)$/)?.[0] ?? ''
        let length = prefix.length
        for (const secret of keys.values()) {
          for (let size = Math.min(value.length, secret.length - 1); size > length; size--) {
            if (value.endsWith(secret.slice(0, size))) {
              length = size
              break
            }
          }
        }
        if (length) {
          pending = value.slice(-length)
          value = value.slice(0, -length)
        }
      }
      return redact(value)
    }
  }
  function report(
    p: Provider,
    subscriptionConnected: boolean,
    data: Pick<ConnectionInfo, 'models' | 'skills' | 'note' | 'skillLookup'>
  ) {
    probes.set(p, {
      skillLookup: subscriptionConnected ? data.skillLookup : 'failed',
      subscriptionConnected,
      models: data.models,
      skills: data.skills,
      note: data.note
    })
  }
  return { info, update, key, redact, report, streamFilter }
}
