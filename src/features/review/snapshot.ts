import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../../main/storage/open'
import type { Id, ReviewScope } from '../../shared/contracts'
import { git } from '../worktrees/git'

// 내용을 읽지도 지문에 넣지도 않는 파일
export const sensitive = (path: string) =>
  /(^|\/)(\.env(\.[^/]*)?|\.npmrc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx))$/i.test(path)
const names = (output: string) => output.split('\0').filter(Boolean)
const limit = 1000000

export function snapshot(store: Store) {
  function root(spaceId: Id) {
    const space = store.db
      .prepare(
        `SELECT t.path FROM spaces s LEFT JOIN worktrees t ON t.id=s.worktreeId AND t.projectId=s.projectId WHERE s.id=?`
      )
      .get(spaceId)
    if (!space) throw new Error('deny')
    return store.mode === 'live' && space.path ? String(space.path) : null
  }
  async function refs(spaceId: Id) {
    const path = root(spaceId)
    if (!path) return []
    return (await git(path, 'for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'))
      .split('\n')
      .filter((n) => n && !n.endsWith('/HEAD'))
  }
  // 고르지 않았어도 지금 읽을 수 있는 미추적 파일과, 읽지 않는 파일의 이유를 나눈다
  async function untrackedFiles(path: string) {
    const all = names(await git(path, 'status', '--porcelain', '-z', '--untracked-files=all'))
      .filter((e) => e.startsWith('?? '))
      .map((e) => e.slice(3))
    const readable: string[] = [],
      skipped: ReviewScope['skipped'] = []
    for (const name of all) {
      if (sensitive(name)) {
        skipped.push({ path: name, reason: '민감 파일 제외' })
        continue
      }
      const stat = lstatSync(join(path, name), { throwIfNoEntry: false })
      if (!stat?.isFile()) skipped.push({ path: name, reason: '일반 파일 아님' })
      else if (stat.size > limit) skipped.push({ path: name, reason: '크기 초과' })
      else readable.push(name)
    }
    return { readable, skipped }
  }
  // 워크트리를 읽기만 한다. 기준 커밋부터 인덱스와 작업 파일까지의 변경 내용을 지문에 넣는다.
  async function captureScope(spaceId: Id, baseRef: string, untracked: string[] = []): Promise<ReviewScope> {
    const path = root(spaceId)
    if (!path) throw new Error('unavailable')
    if (
      typeof baseRef !== 'string' ||
      !/^[A-Za-z0-9][\w./-]{0,200}$/.test(baseRef) ||
      baseRef.includes('..') ||
      !Array.isArray(untracked) ||
      new Set(untracked).size !== untracked.length
    )
      throw new Error('deny')
    const head = await git(path, 'rev-parse', '--verify', 'HEAD^{commit}')
    const target = await git(path, 'rev-parse', '--verify', '--end-of-options', baseRef + '^{commit}')
    const base = await git(path, 'merge-base', head, target)
    const changed = names(await git(path, 'diff', '--name-only', '-z', base))
    const { readable, skipped } = await untrackedFiles(path)
    if (untracked.some((name) => !readable.includes(name))) throw new Error('deny')
    for (const name of changed) if (sensitive(name)) skipped.push({ path: name, reason: '민감 파일 제외' })
    for (const name of readable)
      if (!untracked.includes(name)) skipped.push({ path: name, reason: '선택하지 않음' })
    const scope = ['--', '.', ...changed.filter(sensitive).map((name) => ':(exclude,literal)' + name)]
    const options = ['--no-ext-diff', '--no-textconv']
    const hash = createHash('sha256')
    for (const part of [
      base,
      head,
      await git(path, 'diff', ...options, '--cached', base, ...scope),
      await git(path, 'diff', ...options, base, ...scope)
    ])
      hash.update(part).update('\0')
    const selected = [...untracked].sort()
    for (const name of selected)
      hash
        .update(name)
        .update('\0')
        .update(createHash('sha256').update(readFileSync(join(path, name))).digest('hex'))
    return {
      baseRef,
      base,
      head,
      files: changed.filter((name) => !sensitive(name)).sort(),
      untracked: selected,
      skipped: skipped.sort((a, b) => a.path.localeCompare(b.path)),
      digest: hash.digest('hex')
    }
  }
  // 고른 파일 하나의 기준 대비 변경 내용을 읽는다. 리뷰 대상에 들어 있는 파일만 보여 준다.
  async function patch(spaceId: Id, baseRef: string, file?: string) {
    const scope = await captureScope(spaceId, baseRef)
    const chosen = file && scope.files.includes(file) ? file : ''
    const text = chosen
      ? await git(root(spaceId)!, 'diff', '--no-ext-diff', '--no-textconv', scope.base, '--', ':(literal)' + chosen)
      : ''
    return { ...scope, file: chosen, patch: text.slice(0, 200000), truncated: text.length > 200000 }
  }
  async function candidates(spaceId: Id) {
    const path = root(spaceId)
    return path ? (await untrackedFiles(path)).readable : []
  }
  return { captureScope, refs, root, candidates, patch }
}
