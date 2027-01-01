import { expect, test } from './fixtures/app'
import { setupConnections } from './fixtures/connections'

test('changing the provider endpoint clears a draft key in either direction', async ({ page, tauri }) => {
  setupConnections(tauri)
  const entitlement = {
    localUltimate: true,
    ultimateActive: true,
    sessionPhase: 'signedIn',
    fetchedAtMs: Date.now(),
  }
  tauri.handle('get_entitlement', () => entitlement)
  tauri.handle('refresh_entitlement', () => entitlement)
  tauri.handle('activate_device', () => ({ deviceId: 'example-device', limit: 5, used: 1 }))
  await page.addInitScript(() => {
    const token = `e30.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.example`
    localStorage.setItem('account', JSON.stringify({ token, username: 'Example' }))
    localStorage.setItem('lang', 'enUS')
  })
  const checks: unknown[] = []
  tauri.handle('validate_llm_config', (config) => {
    checks.push(config)
    return true
  })
  await page.goto('/settings?tab=ai')
  await page.getByRole('button', { name: 'Add Provider', exact: true }).click()
  const form = page.getByRole('dialog')
  const apiKey = form.locator('#api-key')
  const select = async (name: string) => {
    await form.getByRole('combobox').first().click()
    await page.getByRole('option', { name, exact: true }).click()
  }

  await select('OpenAI')
  await apiKey.fill('synthetic-first')
  await select('Infron')
  await expect(form.locator('#name')).toHaveValue('Infron')
  await expect(apiKey).toHaveValue('')
  await expect(form.locator('#models')).toHaveAttribute('placeholder', 'openai/gpt-4o-mini')
  await apiKey.fill('synthetic-second')
  await select('OpenAI')
  await expect(apiKey).toHaveValue('')
  await expect(form.locator('#models')).not.toHaveAttribute('placeholder', 'openai/gpt-4o-mini')
  await select('Infron')
  await apiKey.fill('synthetic-final')
  await form.locator('#models').fill('openai/gpt-4o-mini')
  await form.getByRole('button', { name: 'Save Provider' }).click()
  await expect(form).toBeHidden()
  await page.reload()
  await page.getByText('Infron', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Test', exact: true }).click()
  await expect(page.getByText('Connection successful').first()).toBeVisible()
  expect(checks).toEqual([
    expect.objectContaining({
      provider: 'openai',
      baseUrl: 'https://llm.onerouter.pro/v1',
      model: 'openai/gpt-4o-mini',
      apiKey: 'synthetic-final',
    }),
  ])
})
