import { _electron } from 'playwright-core'
import electron from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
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
  execFileSync('git', ['clone', '-q', '-b', 'main', 'tests/fixtures/repo.bundle', repo])
  await check(async (page) => {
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
  console.log('Loopbox demo, Git workspace, switch and restart passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
