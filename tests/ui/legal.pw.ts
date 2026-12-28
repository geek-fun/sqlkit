import { expect, test } from './fixtures/app'
import { setupConnections } from './fixtures/connections'

const targets = [
  {
    platform: 'macos',
    locale: 'en-US',
    viewport: { width: 1280, height: 800 },
  },
  {
    platform: 'windows',
    locale: 'pt-BR',
    viewport: { width: 960, height: 640 },
  },
  {
    platform: 'linux',
    locale: 'es-ES',
    viewport: { width: 1024, height: 768 },
  },
  {
    platform: 'ohos',
    locale: 'zh-Hans-CN',
    viewport: { width: 900, height: 600 },
  },
  {
    platform: 'ios',
    locale: 'zh-Hant-TW',
    viewport: { width: 390, height: 844 },
  },
  {
    platform: 'android',
    locale: 'ja-JP',
    viewport: { width: 360, height: 740 },
  },
  {
    platform: 'android',
    locale: 'ko-KR',
    viewport: { width: 800, height: 600 },
  },
]

for (const { platform, locale, viewport } of targets) {
  const touch = platform === 'ios' || platform === 'android'
  test.describe(`${platform} ${locale} legal documents`, () => {
    test.use({
      locale,
      viewport,
      hasTouch: touch,
      deviceScaleFactor: platform === 'windows'
        ? 1.5
        : 1,
      colorScheme: platform === 'ohos' || platform === 'ios'
        ? 'dark'
        : 'light',
    })

    test('About uses the resolved language at each click without signing in', async ({ page, tauri }, testInfo) => {
      setupConnections(tauri)
      await page.addInitScript((platform) => {
        Object.assign(window, {
          isTauri: true,
          __TAURI_OS_PLUGIN_INTERNALS__: { platform },
        })
      }, platform)
      tauri.handle('mobile_account', () => null)
      tauri.handle('plugin:app|version', () => '1.1.0')
      if (platform === 'ohos')
        tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', () => null)
      tauri.handle('detect_system_proxy', () => null)
      tauri.handle('get_ai_permissions', () => ({
        connection_permissions: {},
        permission_defaults: { read: true },
      }))
      let calls: Record<string, unknown>[] = []
      tauri.handle('open_legal_document', (args) => {
        calls = [...calls, args]
      })
      await page.goto('/settings')
      if (touch || platform === 'ohos')
        await expect(page.locator('html')).toHaveClass(touch ? /touch-app/ : /ohos-app/)

      const footer = page.locator('footer').filter({
        has: page.locator('button[aria-busy]'),
      })
      const terms = footer.getByRole('button').first()
      const privacy = footer.getByRole('button').last()
      await expect(footer.getByRole('button')).toHaveCount(2)
      const expected = locale.replace('Hans-', '').replace('Hant-', '')
      await privacy.scrollIntoViewIfNeeded()
      await expect(privacy).toBeInViewport()
      await expect.poll(() => footer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      if (touch) {
        expect((await terms.boundingBox())?.height).toBeGreaterThanOrEqual(48)
        await privacy.tap()
      }
      else {
        await privacy.press('Enter')
      }
      await expect.poll(() => calls).toEqual([
        { document: 'privacy', locale: expected },
      ])
      await page.screenshot({
        path: testInfo.outputPath('about.png'),
        animations: 'disabled',
      })

      const chinese = expected.startsWith('zh')
      await page.locator(chinese ? '#lang-enUS-label' : '#lang-zhCN-label').click()
      await expect(terms).toHaveAccessibleName(chinese ? 'Terms of Service' : '用户协议')
      await terms.click()
      await expect.poll(() => calls[1]).toEqual({
        document: 'terms',
        locale: chinese ? 'en-US' : 'zh-CN',
      })
      await expect(page).toHaveURL(/\/settings$/)
    })
  })
}

test('a failed open stays actionable and a pending request cannot open two windows', async ({ page, tauri }) => {
  setupConnections(tauri)
  tauri.handle('plugin:app|version', () => '1.1.0')
  tauri.handle('detect_system_proxy', () => null)
  tauri.handle('get_ai_permissions', () => ({ connection_permissions: {}, permission_defaults: {} }))
  let rejectOpen!: () => void
  let calls = 0
  tauri.handle('open_legal_document', () => {
    calls += 1
    if (calls === 1) {
      return new Promise((_, reject) => {
        rejectOpen = () => reject(new Error('browser unavailable'))
      })
    }
  })
  await page.goto('/settings')
  const privacy = page.getByRole('button', { name: 'Privacy Policy', exact: true })
  await privacy.press('Space')
  await expect(privacy).toHaveAttribute('aria-busy', 'true')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  rejectOpen()
  await expect(page.getByRole('alert')).toContainText('Couldn’t open Privacy Policy')
  expect(calls).toBe(1)
  await expect(privacy).toBeFocused()
  await privacy.click()
  await expect.poll(() => calls).toBe(2)
  await expect(page.getByRole('alert')).toHaveCount(0)
})
