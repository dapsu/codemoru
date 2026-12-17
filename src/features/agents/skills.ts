import { createHash } from 'node:crypto'
import { readFileSync, lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../../main/storage/open'
import type { ConnectionInfo, Provider, Route, SkillOption } from '../../shared/contracts'
import { skillOptions } from './recommend'
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
function read(root: string, relative: string) {
  const path = join(root, relative)
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128000 || realpathSync(path) !== path)
    throw new Error('deny')
  return readFileSync(path, 'utf8')
}
function manifest(root: string) {
  for (const file of ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json', 'package.json']) {
    try {
      const data = JSON.parse(read(root, file))
      if (
        data.name === 'superpowers' &&
        typeof data.version === 'string' &&
        /^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(data.version)
      )
        return data.version as string
    } catch {
      continue
    }
  }
  throw new Error('skillSource')
}
export function skillCatalog(
  store: Store,
  info: (p: Provider) => ConnectionInfo,
  native?: (provider: Provider, model: string, option: SkillOption) => boolean
) {
  let root = String(store.db.prepare('SELECT root FROM skill_install WHERE singleton=1').get()?.root ?? '')
  function connect(path: string) {
    if (store.mode !== 'live') throw new Error('deny')
    const dir = realpathSync(path)
    manifest(dir)
    store.db.prepare('INSERT OR REPLACE INTO skill_install VALUES(1,?)').run(dir)
    root = dir
  }
  function entries(provider: Provider, route: Route, model: string) {
    const connection = info(provider)
    const demo = store.mode === 'demo'
    const ready = demo
      ? route === 'demo'
      : route === 'api'
        ? connection.enabled && connection.ready
        : route === 'subscription' &&
          connection.subscriptionConnected &&
          (!model || connection.models.some((m) => m.value === model))
    const names = route === 'subscription' ? connection.skills : []
    return skillOptions(names, store.mode).map((base): { option: SkillOption; body: string } => {
      const { instructions, ...meta } = base
      const option: SkillOption = {
        ...meta,
        digest: digest(instructions),
        requires: [],
        method: instructions ? 'builtin' : 'blocked'
      }
      if (instructions) return { option, body: instructions }
      if (base.name === 'subagent-driven-development') return { option, body: '' }
      if (!demo && !root) {
        option.reason =
          connection.skillLookup === 'failed'
            ? '제공사 조회 실패 · 설치 폴더 미연결'
            : base.reason + ' · 설치 폴더 미연결'
        return { option, body: '' }
      }
      try {
        const version = demo ? 'demo' : manifest(root)
        const body = demo
          ? '---\nname: ' + base.name + '\nallowed-tools: []\n---\nLoopbox 모의 절차 · ' + base.name
          : read(root, 'skills/' + base.name + '/SKILL.md')
        const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(body)?.[1] ?? ''
        if (!header.split(/\r?\n/).includes('name: ' + base.name)) throw new Error('skillSource')
        option.version = version
        option.digest = digest(body)
        option.key = base.key + ':' + version + ':' + digest(root + ':' + body)
        if (demo) option.source = 'Loopbox 모의 설치본'
        const tools = header.match(/^allowed-tools:[ \t]*(.+)$/m)?.[1].trim()
        const unsupported =
          /(?:commit|git\s|sub[ -]?agent|커밋|위임|에이전트|명령\s*실행|\.sh\b|\.md\b|\b(?:bash|shell|powershell|exec|scripts?|curl|npm|python|tools?)\b|https?:|\]\s*\(|\.\.\/)/i
        const supported =
          tools === '[]' &&
          header.match(/^allowed-tools:/gm)?.length === 1 &&
          !unsupported.test(body.replace(/^allowed-tools:[ \t]*\[\]\s*$/m, ''))
        if (!supported) option.requires = ['도구 또는 자료 확인 필요']
        option.reason = !supported
          ? '필요 도구 또는 외부 자료 확인 불가'
          : !ready
            ? '연결 또는 모델 미확인'
            : ''
        if (!option.reason)
          option.method =
            route === 'subscription' && native?.(provider, model, option) ? 'native' : 'instructions'
        return { option, body: option.reason ? '' : body }
      } catch {
        option.reason = '설치본 없음 또는 출처·버전 확인 실패'
        return { option, body: '' }
      }
    })
  }
  function resolve(provider: Provider, route: Route, model: string, key: string) {
    const found = entries(provider, route, model).find((e) => e.option.key === key)
    if (!found || found.option.method === 'blocked') throw new Error('skillChanged')
    return found
  }
  async function listSkills(provider: Provider, route: Route, model: string) {
    return entries(provider, route, model).map((e) => e.option)
  }
  return { connect, listSkills, resolve }
}
