import type { ServerConfig } from '../../src/datasources'
import { Buffer } from 'node:buffer'
import { expect, test } from './fixtures/app'

const demoConnection = (id: string, name: string, db_type: string, database: string, port: number): ServerConfig => ({
  id,
  name,
  db_type,
  database,
  port,
  host: 'database.invalid',
  username: 'tester',
})

const warehouse = demoConnection('warehouse', 'Local Warehouse', 'MySQL', 'inventory', 3306)
const ledger = demoConnection('ledger', 'Staging Ledger', 'PostgreSQL', 'accounting', 5432)

test.beforeEach(async ({ page, tauri }) => {
  const now = Date.now()
  const accessToken = `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + 600 })).toString('base64url')}.example`
  await page.addInitScript(({ accessToken }) => {
    localStorage.setItem('account', JSON.stringify({ token: accessToken, username: 'Example' }))
  }, { accessToken })
  const entitlement = {
    localUltimate: true,
    ultimateActive: true,
    fetchedAtMs: now,
    sessionPhase: 'signedIn',
  }
  tauri.handle('get_entitlement', () => entitlement)
  tauri.handle('refresh_entitlement', () => entitlement)
  tauri.handle('activate_device', () => ({ deviceId: 'example-device', limit: 5, used: 1 }))
  tauri.handle('list_connections', () => [warehouse, ledger])
  tauri.handle('list_ssh_profiles', () => [])
  tauri.handle('connect_server', ({ config }) => {
    const { database } = config as ServerConfig
    return { is_connected: true, current_database: database }
  })
  tauri.handle('list_databases', ({ connectionId }) => (connectionId === warehouse.id
    ? ['inventory']
    : ['accounting']))
  tauri.handle('list_schemas', () => [])
  tauri.handle('list_tables', () => [])
  tauri.handle('list_views', () => [])
  tauri.handle('list_functions', () => [])
  tauri.handle('list_procedures', () => [])
  tauri.handle('list_triggers', () => [])
  tauri.handle('list_saved_queries', () => [])
  tauri.handle('read_saved_queries_metadata', () => ({}))
  tauri.handle('load_agent_sessions', () => [])
  tauri.handle('load_attached_sources', () => [])
  tauri.handle('load_confirmation_rules', () => [])
  tauri.handle('list_query_history', () => [])
  tauri.handle('get_agent_context_usage', () => null)
})

test('shows pointer-down pressed feedback without geometry shift and preserves persistent shell across routes', async ({ page }) => {
  await page.goto('/connections')

  const nav = page.locator('aside nav').first()
  const queriesNavButton = nav.getByRole('button', { name: 'Queries', exact: true })
  const historyNavButton = nav.getByRole('button', { name: 'History', exact: true })

  // Verify persistent shell identity across route transitions
  await page.evaluate(() => {
    const navEl = document.querySelector('aside nav')
    const headerEl = document.querySelector('main > header')
    ;(window as unknown as Record<string, unknown>).__persistedNav = navEl
    ;(window as unknown as Record<string, unknown>).__persistedHeader = headerEl
  })

  // Resting state: ::after scrim is invisible
  const restingScrim = await historyNavButton.evaluate(el => Number(getComputedStyle(el, '::after').opacity))
  expect(restingScrim).toBe(0)

  const beforeBox = await historyNavButton.boundingBox()
  expect(beforeBox).not.toBeNull()

  // Hold pointer down and verify scrim becomes visible before release with 0px layout shift
  await page.mouse.move(beforeBox!.x + beforeBox!.width / 2, beforeBox!.y + beforeBox!.height / 2)
  await page.mouse.down()
  await expect.poll(async () => historyNavButton.evaluate(el => Number(getComputedStyle(el, '::after').opacity))).toBeGreaterThan(0.05)

  const pressedBox = await historyNavButton.boundingBox()
  expect(pressedBox).toEqual(beforeBox)

  await page.mouse.up()
  await expect(page).toHaveURL('/history')

  // Shell DOM nodes must remain the exact same instances (no remount blink)
  const shellPreserved = await page.evaluate(() => ({
    navSame: document.querySelector('aside nav') === (window as unknown as Record<string, unknown>).__persistedNav,
    headerSame: document.querySelector('main > header') === (window as unknown as Record<string, unknown>).__persistedHeader,
  }))
  expect(shellPreserved).toEqual({ navSame: true, headerSame: true })

  // Navigate to queries and verify connection tab pointer-down pressed scrim + 0px shift
  await page.goto('/connections')
  await page.getByRole('button', { name: 'Connect · Local Warehouse', exact: true }).click()
  await expect(page).toHaveURL(/\/queries/)
  await page.goto('/connections')
  await page.getByRole('button', { name: 'Connect · Staging Ledger', exact: true }).click()

  const firstTab = page.getByRole('tab', { name: 'Local Warehouse' })
  await expect(firstTab).toBeVisible()
  const tabRestingOpacity = await firstTab.evaluate(el => Number(getComputedStyle(el, '::after').opacity))
  expect(tabRestingOpacity).toBe(0)

  const tabBeforeBox = await firstTab.boundingBox()
  await page.mouse.move(tabBeforeBox!.x + tabBeforeBox!.width / 2, tabBeforeBox!.y + tabBeforeBox!.height / 2)
  await page.mouse.down()
  await expect.poll(async () => firstTab.evaluate(el => Number(getComputedStyle(el, '::after').opacity))).toBeGreaterThan(0.05)
  const tabPressedBox = await firstTab.boundingBox()
  expect(tabPressedBox).toEqual(tabBeforeBox)
  await page.mouse.up()
  await expect(firstTab).toHaveAttribute('aria-selected', 'true')

  // Utility pane swap between Tasks and AI Assistant works smoothly
  await page.getByRole('button', { name: 'Tasks', exact: true }).click()
  const pane = page.locator('#app-utility-pane')
  await expect(pane.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible()
  await pane.getByRole('button', { name: 'AI Assistant', exact: true }).click()
  await expect(pane.getByRole('heading', { name: 'AI Assistant', exact: true })).toBeVisible()
  await expect(queriesNavButton).toHaveAttribute('aria-current', 'page')
})

test('honors prefers-reduced-motion across pressable scrims and route transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/connections')

  const nav = page.locator('aside nav').first()
  const historyNavButton = nav.getByRole('button', { name: 'History', exact: true })

  const reducedStyles = await historyNavButton.evaluate(el => ({
    buttonTransition: getComputedStyle(el).transitionDuration,
    scrimTransition: getComputedStyle(el, '::after').transitionDuration,
  }))
  expect(reducedStyles.buttonTransition).toBe('0s')
  expect(reducedStyles.scrimTransition).toBe('0s')

  await historyNavButton.click()
  await expect(page).toHaveURL('/history')
  const runningAnimations = await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length)
  expect(runningAnimations).toBe(0)
})
