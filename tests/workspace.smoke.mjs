import { _electron } from 'playwright-core'
import electron from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'Loopbox '))
const repo = join(dir, '음악 저장소')
const profile = join(dir, 'profile')
async function check(run) {
  const app = await _electron.launch({
    executablePath: electron,
    env: { ...process.env, PATH: dir + ':' + process.env.PATH },
    args: ['--user-data-dir=' + profile, '.'],
    timeout: 15000
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, repo)
    await run(page)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}

try {
  // Never invoke a real provider from a live-mode UI test.
  writeFileSync(join(dir, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  writeFileSync(
    join(dir, 'claude'),
    `#!/bin/sh
case " $* " in
  *" auth status "*) echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}' ;;
  *" --input-format stream-json "*)
    read -r request
    echo '{"type":"control_response","response":{"subtype":"success","request_id":"models","response":{"models":[{"value":"default","displayName":"Default"},{"value":"loopbox","displayName":"Loopbox Pro"}]}}}' ;;
  *" --model loopbox "*)
    echo '{"type":"system","subtype":"init","session_id":"loopbox","tools":[]}'
    echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Loopbox 응답"}]}}'
    echo '{"type":"result","is_error":false}' ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 }
  )
  execFileSync('git', ['clone', '-q', '-b', 'main', 'tests/fixtures/repo.bundle', repo])
  await check(async (page) => {
    await page.getByRole('button', { name: 'AI 세션' }).click()
    await page.getByText('새 세션', { exact: true }).click()
    await page.getByLabel('세션 유형').selectOption('lead')
    await page.getByText('세션 만들기').click()
    const message = page.getByLabel('메시지', { exact: true })
    await message.fill('필터 검토')
    await page.getByLabel('보내기').click()
    await page.getByText('이번만 허용').waitFor()
    assert.equal(await page.getByRole('button', { name: '세션 삭제' }).isDisabled(), true)
    const newButton = page.getByText('새 세션', { exact: true })
    assert.ok((await newButton.boundingBox()).height < 50, '새 세션 버튼은 한 줄로 표시')
    await page.locator('.entry').filter({ hasText: '재생 통계' }).click()
    await page.getByRole('heading', { name: '재생 통계 시각화' }).waitFor()
    await page.getByText('대기 1', { exact: true }).waitFor()
    await page.locator('.entry').filter({ hasText: '트랙 필터' }).click()
    await page.getByText('이번만 허용').click()
    await page.getByText('작업 목록 보기').waitFor()
    await page.getByText('제공사 변경').click()
    await page.getByRole('radio', { name: 'Claude · 데모' }).check()
    await page.getByLabel('요약').fill('필터 테스트')
    await page.getByLabel('필터 검토').check()
    assert.equal(await page.locator('.preview').innerText(), '요약\n필터 테스트\n\n필터 검토')
    await page.getByText('새 세션에 복사').click()
    await page.getByText('Claude · 대표', { exact: true }).waitFor()
    assert.equal(await message.inputValue(), '요약\n필터 테스트\n\n필터 검토')
    await page.getByLabel('모델 선택').selectOption('Loopbox')
    await page.getByLabel('세션 선택').selectOption({ index: 0 })
    await page.getByText('작업 목록 보기').waitFor()
    assert.equal(await message.inputValue(), '')
    await page.getByLabel('세션 선택').selectOption({ index: 1 })
    await page.getByText('Claude · 대표', { exact: true }).waitFor()
  })
  await check(async (page) => {
    await page.getByRole('button', { name: 'AI 세션' }).click()
    await page.getByText('Claude · 대표', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('모델 선택').inputValue(), 'Loopbox')
    assert.equal(
      await page.getByLabel('메시지', { exact: true }).inputValue(),
      '요약\n필터 테스트\n\n필터 검토'
    )
    const remove = page.getByRole('button', { name: '세션 삭제', exact: true })
    await remove.click()
    await page.getByRole('button', { name: '취소', exact: true }).click()
    assert.equal(await page.getByLabel('세션 선택').locator('option').count(), 2)
    await remove.click()
    await page.getByRole('button', { name: '삭제', exact: true }).click()
    await page.getByText('작업 목록 보기').waitFor()
    assert.equal(await page.getByLabel('세션 선택').locator('option').count(), 1)
    await remove.click()
    await page.getByRole('button', { name: '삭제', exact: true }).click()
    await page.getByText('새 세션을 열어 이 스페이스에서 대화를 시작하세요.').waitFor()
    assert.equal(await page.getByLabel('세션 선택').count(), 0)
    await page.getByRole('button', { name: 'AI 세션' }).click()
    await page.getByLabel('스페이스 검색').fill('로그인')
    await page.locator('.entry').click()
    await page.getByRole('heading', { name: '로그인 버그 수정' }).waitFor()
    await page.getByTitle('작업 추가').click()
    await page.getByLabel('작업명').fill('로그인 테스트')
    await page.locator('form button.primary').click()
    await page.locator('.task').click()
    await page.locator('.task[aria-pressed=true]').waitFor()
    await page.getByText('실사용으로 전환').click()
    await page.getByText('저장소 선택').click()
    await page.getByTitle('그룹 추가').click()
    await page.getByLabel('그룹 이름').fill('라이브러리')
    await page.getByLabel('통합 브랜치').fill('feat/music-library')
    await page.getByText('그룹 만들기').click()
    await page.locator('aside > .primary').click()
    await page.getByLabel('업무 주제').fill('트랙 필터')
    await page.locator('dialog select').first().selectOption({ label: '라이브러리' })
    await page.getByLabel('새 브랜치', { exact: true }).fill('feat/track')
    await page.getByText('스페이스 만들기').click()
    await page.getByRole('heading', { name: '트랙 필터' }).waitFor()
    await page.getByText('feat/music-library', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'AI 세션' }).click()
    await page.getByTitle('연결 설정').click()
    assert.equal(await page.getByText('API 켜기', { exact: true }).isDisabled(), true)
    await page.getByLabel('닫기', { exact: true }).click()
    await page.getByText('새 세션', { exact: true }).click()
    await page.getByLabel('AI 제공사').selectOption('claude')
    await page.getByText('세션 만들기').click()
    const message = page.getByLabel('메시지', { exact: true })
    // The fake rejects the default model. Retrying with the discovered ID must be immediate too.
    await message.fill('Loopbox')
    await message.press('Enter')
    assert.equal(await page.locator('dialog[open]').count(), 0)
    await page.locator('.messages .failed').waitFor()
    const picker = page.getByLabel('모델 선택')
    await picker.selectOption({ label: 'Loopbox Pro' })
    assert.deepEqual(await picker.locator('option').allTextContents(), ['기본 모델', 'Loopbox Pro'])
    await message.fill('Loopbox 다시')
    await page.getByLabel('보내기').click()
    await page.getByText('Loopbox 응답', { exact: false }).last().waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.equal(await page.locator('.messages .user').count(), 2)
    assert.equal(await page.locator('.messages .delta').count(), 1)
    await page.getByRole('button', { name: '제공사 변경' }).click()
    await page.getByText('변경할 수 있는 연결이 없습니다.').waitFor()
    assert.equal(await page.getByRole('radio').count(), 0)
    await page.getByRole('button', { name: '연결 설정 열기' }).click()
    assert.equal(await page.getByLabel('연결 제공사').inputValue(), 'codex')
    await page.locator('dialog').last().getByLabel('닫기', { exact: true }).click()
    await page.getByText('변경할 수 있는 연결이 없습니다.').waitFor()
    await page.getByLabel('닫기', { exact: true }).click()
    await page.getByTitle('연결 설정').click()
    await page.getByLabel(/별도 과금을 확인/).check()
    await page.getByLabel('API 키', { exact: true }).fill('loopbox-fake-key')
    await page.getByText('API 켜기', { exact: true }).click()
    await page.getByText('API 끄기', { exact: true }).waitFor()
    await page.getByLabel('닫기', { exact: true }).click()
    await page.getByText('새 세션', { exact: true }).click()
    await page.getByText('세션 만들기').click()
    const route = page.getByLabel('연결 경로')
    assert.equal(await route.inputValue(), 'subscription')
    await route.selectOption('api')
    await message.fill('유료 전송 취소')
    await page.getByLabel('보내기', { exact: true }).click()
    await page.getByText('유료 API로 보내기', { exact: true }).waitFor()
    await page.getByLabel('닫기', { exact: true }).click()
    assert.equal(await page.locator('.messages .user').count(), 0)
    await page.getByText('새 세션', { exact: true }).click()
    await page.getByLabel('AI 제공사').selectOption('codex')
    await page.getByText('세션 만들기').click()
    await page.getByText('Codex · 자유', { exact: true }).waitFor()
    await message.fill('Loopbox Codex')
    await page.getByLabel('보내기', { exact: true }).click()
    await page.locator('.messages .failed').waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 0)
    await page.getByRole('button', { name: '제공사 변경' }).click()
    const subscription = page.getByRole('radio', { name: 'Claude · 구독 로그인' })
    const paid = page.getByRole('radio', { name: 'Claude · API · 별도 과금' })
    await subscription.waitFor()
    assert.equal(await page.getByRole('radio').count(), 2)
    assert.equal(await paid.isChecked(), false)
    await subscription.check()
    await page.getByText('빈 세션 열기').click()
    await page.getByText('Claude · 자유', { exact: true }).waitFor()
    assert.equal(await message.inputValue(), '')
    assert.equal(await page.locator('.messages .user').count(), 0)
    await page.getByLabel('세션 선택').selectOption({ index: 2 })
    await page.getByText('Codex · 자유', { exact: true }).waitFor()
    await page.getByRole('button', { name: '제공사 변경' }).click()
    await subscription.check()
    await page.getByLabel('요약').fill('Loopbox 요약')
    await paid.check()
    await page.getByText('새 세션에 복사').click()
    await page.getByText('Claude · 자유', { exact: true }).waitFor()
    assert.equal(await message.inputValue(), '요약\nLoopbox 요약')
    assert.equal(await page.locator('.messages .user').count(), 0)
    await message.press('Enter')
    await page.getByText('유료 API로 보내기', { exact: true }).waitFor()
    await page.getByLabel('닫기', { exact: true }).click()
    await page.getByRole('button', { name: 'AI 세션' }).click()
    await page.locator('aside > .primary').click()
    await page.getByLabel('업무 주제').fill('조사')
    await page.locator('dialog select').nth(1).selectOption('none')
    await page.getByText('스페이스 만들기').click()
    await page.getByRole('heading', { name: '조사' }).waitFor()
    await page.locator('.entry').filter({ hasText: '트랙 필터' }).click()
    await page.getByRole('heading', { name: '트랙 필터' }).waitFor()
  })
  await check(async (page) => {
    await page.getByRole('heading', { name: '트랙 필터' }).waitFor()
    await page.locator('dd').filter({ hasText: 'feat/track' }).waitFor()
    assert.equal(await page.locator('.entry').count(), 2)
    await page.getByText('스페이스 보관', { exact: true }).click()
    await page.getByText('보관 해제', { exact: true }).click()
    await page.getByText('연결 해제', { exact: true }).click()
    await page.getByText('워크트리 연결', { exact: true }).click()
    await page.locator('dialog select').selectOption({ index: 1 })
    await page.getByText('연결하기', { exact: true }).click()
    await page.getByText('워크트리 제거…', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  })
  console.log('Loopbox sessions, handoff, consent, Git workspace, switch and restart passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
