import { expect, test } from './fixtures/app'
import { setupConnections } from './fixtures/connections'

test.use({
  userAgent: 'Mozilla/5.0 (PC; OpenHarmony 5.0) AppleWebKit/537.36 ArkWeb/1.0',
  locale: 'zh-CN',
  viewport: { width: 1280, height: 800 },
})

test('HarmonyOS PC keeps a manually selected OpenAI-compatible model after a restart', async ({ page, tauri }) => {
  setupConnections(tauri)
  tauri.handle('set_ohos_window_theme', () => null)
  tauri.handle('ohos_session', ({ request }) => (request as { action: string }).action === 'read'
    ? {
        userId: 'pc',
        email: 'pc@example.com',
        username: 'Example',
        refreshToken: 'lease',
      }
    : null)
  tauri.handle('rotate_session_now', () => ({ access_token: 'access', refresh_token: 'desktop-lease' }))
  const entitlement = {
    sessionPhase: 'signedIn',
    localUltimate: true,
    ultimateActive: true,
    cached: false,
    fetchedAtMs: Date.now(),
  }
  tauri.handle('get_entitlement', () => entitlement)
  tauri.handle('refresh_entitlement', () => entitlement)
  tauri.handle('huawei_billing', () => ({ state: 'empty' }))
  const apiKey = 'synthetic-test-value'
  const baseUrl = 'https://review.example.com/compatible-mode/v1'
  const model = 'qwen-plus'
  const checks: unknown[] = []
  tauri.handle('validate_llm_config', (config) => {
    checks.push(config)
    return true
  })
  await page.addInitScript(() => localStorage.setItem('lang', 'zhCN'))
  await page.goto('/settings?tab=ai')
  await page.getByRole('button', { name: '添加提供商', exact: true }).click({ timeout: 6000 })
  const form = page.getByRole('dialog')
  await form.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Custom OpenAI', exact: true }).click()
  await form.locator('#name').fill('Review model')
  await expect(form.locator('#api-compatibility')).toHaveValue('openai')
  await expect(form.locator('#api-key')).toHaveAttribute('type', 'password')
  await form.locator('#api-key').fill(apiKey)
  await form.locator('#base-url').fill(baseUrl)
  await form.locator('#models').fill(model)
  await form.getByRole('button', { name: '保存提供商' }).click()
  await expect(form).toBeHidden()
  await page.reload()
  await page.getByText('Review model', { exact: true }).first().click()
  await page.getByRole('button', { name: '测试', exact: true }).click({ timeout: 5000 })
  await expect(page.getByText('连接成功').first()).toBeVisible()
  expect(checks).toEqual([
    expect.objectContaining({
      provider: 'openai',
      baseUrl,
      model,
      apiKey,
    }),
  ])
  const chats: unknown[] = []
  tauri.handle('load_attached_sources', () => [])
  tauri.handle('load_confirmation_rules', () => [])
  tauri.handle('load_agent_sessions', () => [
    {
      id: 'review',
      title: 'Read-only exercise',
      status: 'idle',
      created_at: Date.now(),
      updated_at: Date.now(),
      archived_at: null,
      pinned_at: null,
      title_customized: true,
      sources: '[]',
      permissions_mode: 'Ask',
      model_id: null,
    },
  ])
  tauri.handle('load_session_messages', () => [])
  tauri.handle('get_available_tools', () => JSON.stringify({ tools: [], metadata: {} }))
  tauri.handle('get_agent_context_usage', () => null)
  tauri.handle('get_ai_context', () => ({ schema: '', effectivePermissions: {}, readableConnectionIds: [] }))
  tauri.handle('run_agent_loop', async ({ sessionId, settings }) => {
    chats.push(settings)
    await page.evaluate(async (session_id) => {
      const { invoke } = (window as Window & { __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<void> } }).__TAURI_INTERNALS__
      await invoke('plugin:event|emit', {
        event: 'agent-loop-delta',
        payload: { session_id, content: 'SELECT 1 AS ok;' },
      })
      await invoke('plugin:event|emit', {
        event: 'agent-loop-done',
        payload: { session_id },
      })
    }, String(sessionId))
  })
  await page.goto('/data-studio')
  const input = page.locator('textarea.chat-textarea')
  await input.fill('Write a read-only SQLite query returning one as ok. Do not execute it.')
  await input.press('Enter')
  await expect(page.getByText('SELECT 1 AS ok;', { exact: true }).first()).toBeVisible()
  expect(chats).toEqual([
    expect.objectContaining({
      apiCompatibility: 'openai',
      baseUrl,
      model,
      apiKey,
    }),
  ])
  await expect(page.locator('body')).not.toContainText(apiKey)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(apiKey)
})
