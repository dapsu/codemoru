import { test, expect } from 'vitest'
import { openStore } from '../src/main/storage/open'
import { library } from '../src/features/agents/library'
import { classifyRequest } from '../src/features/agents/intent'
import { recommend, resolveSkill, skillOptions } from '../src/features/agents/recommend'
import { sessions } from '../src/features/sessions/events'
import { tempDir } from './temp'
test('reviewWithoutPreviousStage', () => {
  const store = openStore('demo', tempDir())
  const reviewRoles = recommend('review', false, []).map((c) => c.role)
  const nonUiRoles = recommend('design', false, []).map((c) => c.role)
  expect(reviewRoles).toContain('spec-review')
  expect(nonUiRoles).not.toContain('ui-preview')
  expect(recommend('design', true, []).map((c) => c.role)).toContain('ui-preview')
  expect(recommend('analysis', false, ['v'])).not.toEqual(recommend('analysis', false, []))
  const cancelled = sessions(store).snapshot('filter')
  expect(cancelled.sessions).toHaveLength(0)
  store.close()
})
test('shared presets copy roles and permissions, never consent or nested tools', () => {
  const root = tempDir(),
    store = openStore('demo', root)
  const lib = library(store)
  const role = lib.create('필터 검토', '경계 조건 확인', ['conversation'])
  const choice = {
    ...recommend('implementation', false, [])[0],
    role,
    delegated: true,
    permission: 'conversation' as const
  }
  lib.save('검토', [choice])
  expect(() => lib.create('위험', '중첩', ['commit' as never])).toThrow()
  expect(() => lib.save('위험', [{ ...choice, permission: 'write' }])).toThrow()
  store.close()
  const reopened = openStore('demo', root)
  const data = library(reopened).list()
  expect(data.roles.find((r) => r.id === role)?.instructions).toBe('경계 조건 확인')
  expect(data.presets[0].choices[0]).not.toHaveProperty('delegated')
  reopened.close()
})
test('skill availability is explicit for all six procedures', () => {
  const skills = skillOptions(['superpowers:brainstorming'], 'live')
  expect(skills.filter((s) => s.source === 'Superpowers')).toHaveLength(6)
  expect(skills.find((s) => s.name === 'brainstorming' && s.source === 'Superpowers')?.reason).toMatch(/권한/)
  expect(skills.find((s) => s.name === 'subagent-driven-development')?.reason).toBeTruthy()
  expect(skills.find((s) => s.name === 'writing-plans' && s.source === 'Superpowers')?.reason).toMatch(
    /미확인/
  )
})
test('roleDefaultsAndExplicitNone', () => {
  const root = tempDir(),
    store = openStore('demo', root)
  const lib = library(store)
  const intent = classifyRequest('요구사항 분석해 줘')
  const options = skillOptions([], 'demo')
  const analyst = resolveSkill('analyst', intent, {}, options)
  expect(analyst.key).toBe('local:1:brainstorming')
  expect(resolveSkill('analyst', intent, { request: '', preset: analyst.key }, options).key).toBe('')
  expect(resolveSkill('technical-research', intent, {}, options).key).toBe('')
  expect(resolveSkill('technical-research', { ...intent, debug: true }, {}, options).key).toBe(
    'local:1:systematic-debugging'
  )
  expect(resolveSkill('analyst', intent, { preset: 'missing' }, options).available).toBe(false)
  expect(recommend('review', false, [])[0].skill).toBe('local:1:verification-before-completion')
  const choice = { ...recommend('analysis', false, []).at(-1)!, skill: '' }
  lib.save('기존', [choice])
  lib.setDefault({ ...choice, instructions: '테스트 지침', tools: ['conversation'], skill: 'auto' })
  store.close()
  const next = openStore('demo', root)
  const loaded = library(next).list()
  expect(loaded.presets[0].choices[0].skill).toBe('')
  expect(loaded.roles.find((r) => r.id === 'analyst')?.instructions).toBe('테스트 지침')
  expect(loaded.defaults.analyst.skill).toBe('auto')
  next.close()
})
