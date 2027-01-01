import type { Page } from '@playwright/test'
import type { TauriMock } from './fixtures/app'
import { openKey, recoveryCode, vault } from '../../src/sync/crypto'
import { workspaceSyncVisible } from '../../src/sync/visibility'
import { expect, test } from './fixtures/app'
import { ledger, setupConnections, warehouse } from './fixtures/connections'

test.use({
  hasTouch: true,
  viewport: { width: 390, height: 844 },
})

test.beforeEach(async ({ page, tauri }) => {
  setupConnections(tauri)
  tauri.handle('mobile_account', () => null)
  await page.addInitScript(() => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_OS_PLUGIN_INTERNALS__: {
        platform: location.search === '?android'
          ? 'android'
          : location.search === '?ohos'
            ? 'ohos'
            : 'ios',
      },
    })
  })
  tauri.handle('plugin:app|version', () => '1.0.0')
  tauri.handle('detect_system_proxy', () => null)
  tauri.handle('get_ai_permissions', () => ({
    connection_permissions: {},
    permission_defaults: { read: true },
  }))
  tauri.handle('analyze_sql_editability_command', () => ({ editable: false }))
})

test('Android Back dismisses a real dialog, then releases the native listener', async ({ page, tauri }) => {
  let channel: number | undefined
  let removed = false
  tauri.handle('plugin:app|register_listener', ({ event, handler }) => {
    if (event === 'back-button') {
      channel = typeof handler === 'string'
        ? Number(handler.split(':')[1])
        : (handler as { id: number }).id
    }
  })
  tauri.handle('plugin:app|remove_listener', () => {
    removed = true
  })
  await page.goto('/connections?android')
  await page.getByRole('button', { name: 'Add New Connection', exact: true }).tap()
  const form = page.getByRole('dialog')
  await expect(form).toBeVisible()
  await expect.poll(() => channel).toBeDefined()
  await page.evaluate((id) => {
    const api = (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__
    api.runCallback(id, {
      index: 0,
      message: { canGoBack: false },
    })
  }, channel!)
  await expect(form).toBeHidden()
  await expect.poll(() => removed).toBe(true)
})

const resizeTablet = (page: Page) => page.setViewportSize({ width: 1024, height: 768 })
const rail = (page: Page, name: string) => page.locator('.app-rail').getByRole('button', { name, exact: true })
const openWorkspace = async (page: Page, name = warehouse.name) => {
  await page.goto('/connections')
  await page.getByRole('heading', { name }).tap()
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true')
}

const newQuery = async (page: Page, sql: string) => {
  await page.locator('.query-tabs').getByRole('button', { name: 'New query', exact: true }).tap()
  const editor = page.locator('.sql-editor-container')
  await editor.tap()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(sql)
  await expect(editor.locator('.view-line')).toHaveText(sql)
}

for (const size of ['phone', 'tablet']) {
  test(`${size} opens the standard connection form, SSH and settings by touch`, async ({ page }) => {
    if (size === 'tablet')
      await resizeTablet(page)
    await page.goto('/connections')
    await expect(page.locator('[data-tauri-drag-region]')).toHaveCount(0)
    const add = page.getByRole('button', { name: 'Add New Connection', exact: true })
    await expect(add).toBeInViewport()
    await add.tap()
    const form = page.getByRole('dialog')
    const close = form.getByRole('button', {
      name: size === 'tablet'
        ? 'Close'
        : 'Back',
      exact: true,
    })
    await expect(form).toBeVisible()
    await expect(close).toBeInViewport()
    await expect(close).not.toBeFocused()
    await form.getByRole('tab', { name: 'Advanced' }).tap()
    await expect(form).toContainText('SSH')
    await close.tap()
    await expect(form).toBeHidden()
    await rail(page, 'Settings').tap()
    await page.getByRole('tab', { name: 'LLMs' }).tap()
    await expect(page.getByRole('tab', { name: 'LLMs' })).toHaveAttribute('aria-selected', 'true')
  })
}

test('connection editing retains one title and the draft across rotation, resize and cancelled Back', async ({ page }, testInfo) => {
  await page.goto('/connections')
  const add = page.getByRole('button', { name: 'Add New Connection', exact: true })
  await add.tap()
  const form = page.getByRole('dialog')
  const field = form.locator('#name')
  await field.fill('Draft connection')
  const title = (await form.getByRole('heading').first().textContent())?.trim() ?? ''
  expect(title).toBeTruthy()
  for (const viewport of [
    { width: 844, height: 390 },
    { width: 1024, height: 768 },
    { width: 360, height: 740 },
    { width: 360, height: 420 },
  ]) {
    await page.setViewportSize(viewport)
    await expect(field).toHaveValue('Draft connection')
    await expect(form.getByRole('heading', { name: title, exact: true })).toHaveCount(1)
    if (viewport.width === 1024) {
      await expect(form.locator('.mobile-task-bar')).toHaveCount(0)
      await expect(form.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
      continue
    }
    await expect(form.locator('.mobile-task-bar').getByRole('heading')).toHaveText(title)
    await expect.poll(() => form.boundingBox()).toEqual({ x: 0, y: 0, ...viewport })
    expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({
      path: testInfo.outputPath(`connection-${viewport.height}.png`),
    })
  }
  const back = form.getByRole('button', { name: 'Back', exact: true })
  await back.tap()
  const confirmation = page.getByRole('alertdialog')
  await expect(confirmation.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirmation).toBeHidden()
  await expect(field).toHaveValue('Draft connection')
  await page.keyboard.press('Escape')
  await confirmation.getByRole('button', { name: 'Discard', exact: true }).tap()
  await expect(form).toBeHidden()
  await add.tap()
  await expect(field).not.toHaveValue('Draft connection')
  await back.tap()
  await expect(form).toBeHidden()
})

const newUltimateConnection = async (page: Page, tauri: TauriMock) => {
  const access = {
    localUltimate: true,
    ultimateActive: true,
    sessionPhase: 'signedIn',
    fetchedAtMs: Date.now(),
  }
  tauri.handle('mobile_account', ({ request }) => (request as { action: string }).action === 'restore'
    ? { handle: 'test-reference', accountId: 'user', email: 'test@example.com' }
    : null)
  tauri.handle('get_entitlement', () => access)
  tauri.handle('refresh_entitlement', () => access)
  await page.goto('/connections')
  await page.getByTitle('test@example.com').waitFor()
  await page.getByRole('button', { name: 'Add New Connection', exact: true }).tap()
  return page.getByRole('dialog', { name: 'New Connection' })
}

test('async permissions load cleanly and preserve subsequent edits between tabs', async ({ page, tauri }, testInfo) => {
  const parent = await newUltimateConnection(page, tauri)
  const advanced = parent.getByRole('tab', { name: 'Advanced' })
  const basic = parent.getByRole('tab', { name: 'Basic' })
  const back = parent.getByRole('button', { name: 'Back' })
  const permissions = parent.locator('summary').filter({ hasText: 'AI permissions' })
  await advanced.tap()
  await permissions.tap()
  const none = parent.getByRole('radio', { name: 'No access' })
  await none.tap()
  await expect(none).toBeChecked()
  const mark = (await none.boundingBox())!
  expect(mark.height).toBe(mark.width)
  expect((await none.locator('xpath=ancestor::label').boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await basic.tap()
  await advanced.tap()
  await expect(permissions).toContainText('No access')
  await permissions.tap()
  await expect(none).toBeChecked()
  await page.screenshot({
    animations: 'disabled',
    path: testInfo.outputPath('permission-draft.png'),
  })
  await back.tap()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing' }).tap()
  await parent.getByRole('radio', { name: 'Use system default' }).tap()
  await back.tap()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(parent).toBeHidden()
})

test('closing an agent prompt restores the connection draft, scroll position and focus', async ({ page, tauri }, testInfo) => {
  const parent = await newUltimateConnection(page, tauri)
  await page.setViewportSize({ width: 340, height: 380 })
  await parent.locator('#name').fill('Draft')
  await parent.getByRole('tab', { name: 'Advanced' }).tap()
  const add = parent.getByRole('button', { name: 'Add', exact: true })
  await add.scrollIntoViewIfNeeded()
  const before = await parent.evaluate(el => el.scrollTop)
  expect(before).toBeGreaterThan(0)
  expect(await parent.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({
    path: testInfo.outputPath('connection-advanced.png'),
  })
  await add.focus()
  await page.keyboard.press('Enter')
  const child = page.getByRole('dialog', { name: 'Agent Prompt' })
  const prompt = child.getByRole('textbox')
  await prompt.fill('Draft prompt')
  const compactHeight = (await prompt.boundingBox())!.height
  await page.setViewportSize({ width: 340, height: 740 })
  await expect.poll(async () => (await prompt.boundingBox())!.height).toBeGreaterThan(compactHeight + 300)
  await page.setViewportSize({ width: 340, height: 380 })
  await expect(child.getByRole('button', { name: 'Save Prompt' })).toBeInViewport()
  await page.keyboard.press('Escape')
  const confirm = page.getByRole('alertdialog')
  await confirm.getByRole('button', { name: 'Keep editing' }).tap()
  await expect(child.getByRole('textbox')).toHaveValue('Draft prompt')
  await child.getByRole('button', { name: 'Back' }).tap()
  await confirm.getByRole('button', { name: 'Discard', exact: true }).tap()
  await expect(child).toBeHidden()
  await expect(add).toBeFocused()
  expect(await parent.evaluate(el => el.scrollTop)).toBe(before)
  await parent.getByRole('tab', { name: 'Basic' }).tap()
  await expect(parent.locator('#name')).toHaveValue('Draft')
  await parent.locator('#name').fill('')
  await parent.getByRole('button', { name: 'Back' }).tap()
  await expect(parent).toBeHidden()
  await expect(confirm).toHaveCount(0)
})

test('changing a saved query target opens a bottom sheet and dismisses the picker first', async ({ page }, testInfo) => {
  await openWorkspace(page)
  await page.getByRole('button', { name: 'Database Browser', exact: true }).tap()
  await page.getByRole('button', { name: 'Saved Queries', exact: true }).tap()
  await page.getByRole('button', { name: 'inventory.sql', exact: true }).tap()
  await page.getByRole('menuitem', { name: 'Change Target Connection' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Change Target Connection' })
  await expect(sheet).toHaveAttribute('data-mobile-surface', 'sheet')
  await expect(page.locator('[role=menu]')).toHaveCount(0)
  const bounds = await sheet.boundingBox()
  expect(bounds!.y).toBeGreaterThan(0)
  expect(bounds!.y + bounds!.height).toBeCloseTo(844, 0)
  await page.screenshot({
    path: testInfo.outputPath('target-sheet.png'),
  })
  await sheet.getByRole('combobox').tap()
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toBeHidden()
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
})

test('Data Studio uses native agent sessions without activating a desktop device', async ({ page, tauri }) => {
  tauri.handle('mobile_account', ({ request }) => (request as { action: string }).action === 'restore'
    ? { handle: 'example-handle', accountId: 'test', email: 'example@example.com' }
    : null)
  const entitlement = {
    localUltimate: true,
    ultimateActive: true,
    fetchedAtMs: Date.now(),
    sessionPhase: 'signedIn',
  }
  tauri.handle('get_entitlement', () => entitlement)
  tauri.handle('refresh_entitlement', () => entitlement)
  tauri.handle('refresh_avatar', () => null)
  tauri.handle('load_attached_sources', () => [])
  let loaded = false
  tauri.handle('load_agent_sessions', () => {
    loaded = true
    return []
  })
  await page.goto('/connections')
  await rail(page, 'Data Studio').tap()
  await expect.poll(() => loaded).toBe(true)
  const chat = page.locator('.conversation-pane')
  await expect(chat).toBeInViewport()
  await resizeTablet(page)
  await expect(chat).toBeInViewport()
})

test('table column fields reflow on phones without hiding column actions', async ({ page }, testInfo) => {
  await openWorkspace(page)
  await page.getByRole('button', { name: 'Database Browser', exact: true }).tap()
  await page.getByRole('button', { name: 'Database actions', exact: true }).tap()
  await page.getByRole('menuitem', { name: 'New Table' }).tap()
  const form = page.getByRole('dialog', { name: 'Create Table' })
  await form.getByLabel('Table Name').fill('orders')
  await form.getByLabel('Name', { exact: true }).fill('id')
  await form.getByRole('combobox', { name: 'Type', exact: true }).selectOption('INTEGER')
  await form.getByLabel('PK', { exact: true }).check()
  await form.getByRole('button', { name: 'Add Column' }).tap()
  await form.getByLabel('Name', { exact: true }).last().fill('note')
  await form.getByRole('button', { name: 'Move column up' }).last().tap()
  await expect(form.getByLabel('Name', { exact: true }).first()).toHaveValue('note')
  await expect(form.getByLabel('PK', { exact: true }).last()).toBeChecked()
  expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({
    path: testInfo.outputPath('table-form.png'),
  })
  await form.getByRole('button', { name: 'Remove column' }).first().tap()
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('id')
})

test('phone object browser shows the standard groups, icons and one-line table rows', async ({ page }) => {
  await openWorkspace(page)
  await page.getByRole('button', { name: 'Database Browser', exact: true }).tap()
  const table = page.getByRole('button', { name: 'orders', exact: true })
  await expect(table).toBeVisible()
  await expect(table.locator('.i-lucide-table')).toBeVisible()
  await expect(table.getByText('orders')).toHaveCSS('white-space', 'nowrap')
  for (const name of [
    /^TABLES 1/i,
    /^VIEWS 0/i,
    /^PROCEDURES 0/i,
    /^FUNCTIONS 0/i,
  ])
    await expect(page.getByRole('button', { name })).toBeVisible()
  await table.tap()
  await expect(page.getByText('ITEM-1000')).toBeInViewport()
})

test('connection workspaces preserve independent Monaco drafts and child tabs across resizing', async ({ page }) => {
  await openWorkspace(page)
  await newQuery(page, 'SELECT 42;')
  await rail(page, 'Connections').tap()
  await page.getByRole('heading', { name: ledger.name }).tap()
  await newQuery(page, 'SELECT 27;')
  await resizeTablet(page)
  await page.getByRole('tab', { name: warehouse.name, exact: true }).tap()
  await expect(page.locator('.sql-editor-container .view-line')).toHaveText('SELECT 42;')
  await page.getByRole('tab', { name: ledger.name, exact: true }).tap()
  await expect(page.locator('.sql-editor-container .view-line')).toHaveText('SELECT 27;')
})

test('pending queries stay scoped to their own scripts when replies arrive out of order', async ({ page, tauri }) => {
  const calls: Record<string, unknown>[] = []
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  tauri.handle('execute_query', async (args) => {
    calls.push(args)
    const first = calls.length === 1
    if (first)
      await pending
    return {
      status: 'success',
      data: {
        columns: ['id'],
        columnTypes: ['int'],
        rows: [
          {
            id: first ? 412 : 513,
          },
        ],
      },
    }
  })
  await openWorkspace(page)
  await newQuery(page, 'SELECT 412;')
  const run = page.getByRole('button', { name: 'Execute', exact: true })
  const results = page.locator('.query-result-panel')
  await run.tap()
  await expect(run).toBeDisabled()
  await expect.poll(() => calls).toMatchObject([
    { connectionId: warehouse.id, database: 'inventory' },
  ])
  await newQuery(page, 'SELECT 513;')
  await run.tap()
  await expect(results.getByText('513', { exact: true })).toBeVisible()
  release()
  await resizeTablet(page)
  await page.locator('.query-tabs').getByText('Query 1', { exact: true }).tap()
  await expect(results.getByText('412', { exact: true })).toBeVisible()
  await page.locator('.query-tabs').getByText('Query 2', { exact: true }).tap()
  await expect(results.getByText('513', { exact: true })).toBeVisible()
  expect(calls.map(call => call.sql)).toEqual(['SELECT 412;', 'SELECT 513;'])
})

test('touch target sizes survive desktop styles and inactive queries keep the discard guard', async ({ page }) => {
  await resizeTablet(page)
  await openWorkspace(page)
  await newQuery(page, 'SELECT 1;')
  await newQuery(page, 'SELECT 2;')
  const tabs = page.locator('.query-tabs')
  const close = tabs.locator('.tab-item:not(.tab-item--active) .tab-close-btn').first()
  await expect(close).toHaveCSS('opacity', '1')
  await expect(close).toHaveCSS('width', '44px')
  await expect(close).toHaveCSS('height', '44px')
  await expect(tabs.locator('.new-query-button')).toHaveCSS('width', '44px')
  await expect(page.locator('.sql-editor-container .minimap:visible')).toHaveCount(0)
  await close.tap()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap()
  await expect(tabs.locator('.tab-item')).toHaveCount(2)
  await expect(page.locator('.sql-editor-container .view-line')).toHaveText('SELECT 2;')
})

test('cancelling close keeps the unsaved script and its connection active', async ({ page }) => {
  await openWorkspace(page)
  await newQuery(page, 'SELECT 123;')
  await page.getByRole('button', { name: `Close ${warehouse.name}`, exact: true }).tap()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(warehouse.name)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.sql-editor-container .view-line')).toHaveText('SELECT 123;')
})

test('opening a saved script selects its original connection without running it', async ({ page }) => {
  await resizeTablet(page)
  await openWorkspace(page)
  await page.getByRole('button', { name: 'Saved Queries', exact: true }).tap()
  const actions = page.locator('.saved-query-actions').first()
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(actions).toHaveCSS('width', '44px')
  await actions.tap()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByText('balances.sql', { exact: true }).tap()
  const tab = page.getByRole('tab', { name: ledger.name, exact: true })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tab).toHaveAccessibleDescription('Disconnected')
  await expect(page.locator('.sql-editor-container .view-line')).toHaveText('SELECT 10 AS balance;')
})

test('an unavailable database does not prevent opening a different workspace', async ({ page, tauri }) => {
  tauri.handle('connect_server', ({ config }) => {
    const { id, database } = config as { id: string, database: string }
    if (id === warehouse.id)
      throw new Error('Connection timed out')
    return { is_connected: true, current_database: database }
  })
  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).tap()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Connection timed out')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap()
  await page.getByRole('heading', { name: ledger.name }).tap()
  await expect(page.getByRole('tab', { name: ledger.name, exact: true })).toHaveAttribute('aria-selected', 'true')
})

test('the database browser follows the viewport without duplicating navigation or losing the active object', async ({ page }) => {
  await resizeTablet(page)
  await openWorkspace(page)
  const browser = page.getByRole('button', { name: 'Database Browser', exact: true })
  await expect(browser).toHaveCount(0)
  await page.getByRole('button', { name: 'orders', exact: true }).tap()
  await expect(page.getByText('ITEM-1000')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(browser).toHaveAttribute('aria-expanded', 'false')
  await browser.tap()
  await expect(browser).toHaveAttribute('aria-expanded', 'true')
  await browser.tap()
  await rail(page, 'History').tap()
  await expect(browser).toHaveCount(0)
  await rail(page, 'Queries').tap()
  await expect(page.getByText('ITEM-1000')).toBeVisible()
  await expect(page.getByRole('tab', { name: warehouse.name, exact: true })).toHaveCount(1)
})

const accountSummary = () => ({
  accountId: 'user',
  email: 's***@example.com',
  verified: true,
  methods: ['password', 'google'],
  currentDeviceId: 'local',
  desktopDevices: [
    {
      id: 'desk',
      name: 'Office Mac',
      platform: 'macOS',
      modified: null,
    },
  ],
  access: {
    deviceUsed: 1,
    deviceLimit: 3,
    mobile: {
      phone: {
        id: 'local',
        activationId: 'current',
        model: 'Personal phone',
        platform: 'ios',
      },
      tablet: {
        id: 'remote',
        activationId: 'target',
        model: 'Work tablet',
        platform: 'android',
      },
    },
  },
})

type Change = { kind: string, code?: string }
const openSecurity = async (page: Page, tauri: TauriMock, respond: (change: Change) => unknown, summary = accountSummary(), ohos = false) => {
  const email = 'sample@example.com'
  tauri.handle('mobile_account', ({ request }) => {
    const { action, change } = request as { action: string, change: Change }
    if (action === 'restore')
      return { accountId: 'user', handle: 'local-reference', email }
    if (action === 'providers')
      return { apple: true, google: true }
    if (action === 'security') {
      return change.kind === 'summary'
        ? summary
        : respond(change)
    }
    return null
  })
  tauri.handle('revoke_session', () => null)
  let hydrated = false
  tauri.handle('get_entitlement', ({ tokenPresent }) => {
    hydrated = tokenPresent === true
    return {
      cached: true,
      sessionPhase: 'signedIn',
      fetchedAtMs: Date.now(),
    }
  })
  tauri.handle('refresh_entitlement', () => ({
    sessionPhase: 'signedIn',
    fetchedAtMs: Date.now(),
  }))
  await page.goto(ohos ? '/connections?ohos' : '/connections')
  const chinese = await page.evaluate(() => navigator.language === 'zh-CN')
  await page.getByTitle(email).tap()
  await expect(page.getByRole('menu').getByText(email, { exact: true })).toHaveCount(1)
  await expect.poll(() => hydrated).toBe(true)
  await page.getByRole('menuitem', {
    name: chinese ? 'GEEKFUN 账号' : 'GEEKFUN account',
  }).tap()
  const sheet = page.locator('.account-sheet')
  await expect(sheet.getByText(chinese ? '设备管理' : 'Manage devices')).toBeVisible()
  return {
    sheet,
    tap: (text: string) => sheet.getByText(text, { exact: true }).first().tap(),
    fill: (name: string, value = 'test-password') => sheet.locator(`input[name="${name}"]`).fill(value),
    submit: sheet.locator('button[type=submit]'),
  }
}

const accountWidths = [390, 840]
accountWidths.forEach((width) => {
  test(`HarmonyOS account fades in and out at ${width}px and respects reduced motion`, async ({ page, tauri }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({
      colorScheme: width === 390
        ? 'light'
        : 'dark',
    })
    tauri.handle('ohos_handheld', () => true)
    tauri.handle('set_ohos_window_theme', () => null)
    tauri.handle('set_ohos_back_enabled', () => null)
    tauri.handle('huawei_billing', () => ({ state: 'empty' }))
    await page.goto('/connections?ohos')
    await page.evaluate(() => {
      document.addEventListener('animationstart', (event) => {
        if (event.target instanceof Element && event.target.matches('.account-sheet')) {
          const root = document.documentElement
          root.dataset.transitions = [root.dataset.transitions, event.animationName].filter(Boolean).join(' ')
        }
      })
    })
    const sheet = page.locator('.account-sheet')
    const openLogin = async () => {
      await page.getByTitle('Log in with Geekfun').tap()
      await page.getByRole('menuitem', { name: 'Log in', exact: true }).tap()
      await expect(sheet.locator('input[name=password]')).toBeVisible()
    }
    await openLogin()
    await expect(page.locator('html')).toHaveAttribute('data-transitions', 'task-enter')
    await sheet.getByText('Use email code').tap()
    await expect(sheet.locator('input[name=code]')).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('sqlkit-back')))
    await expect(sheet).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-transitions', 'task-enter task-leave')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openLogin()
    await expect(sheet).toHaveCSS('animation-name', 'none')
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-transitions', 'task-enter task-leave')
  })
})

test('HarmonyOS system Back unwinds child pages before returning control to the OS', async ({ page, tauri }) => {
  let enabled = false
  tauri.handle('ohos_handheld', () => true)
  tauri.handle('set_ohos_window_theme', () => null)
  tauri.handle('set_ohos_back_enabled', (args) => {
    enabled = args.enabled === true
    return null
  })
  tauri.handle('huawei_billing', () => ({ state: 'empty' }))
  const { sheet, tap } = await openSecurity(page, tauri, () => null, accountSummary(), true)
  const back = () => page.evaluate(() => window.dispatchEvent(new Event('sqlkit-back')))
  await expect.poll(() => enabled).toBe(true)
  await tap('Manage devices')
  await expect(sheet.getByText('This device')).toBeVisible()
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveCount(1)
  await back()
  await expect(sheet.getByText('Manage devices')).toBeVisible()
  await expect(sheet.getByText('This device')).toBeHidden()
  await back()
  await expect(sheet).toBeHidden()
  await expect.poll(() => enabled).toBe(false)
})

test('mobile account registration, recovery and deletion stay in the app', async ({ page, tauri }) => {
  const actions: string[] = []
  let removed: unknown
  tauri.handle('workspace_key', (args) => {
    removed = args
    return ''
  })
  let documents: Record<string, unknown>[] = []
  tauri.handle('open_legal_document', (args) => {
    documents = [...documents, args]
  })
  const email = 'sample@example.com'
  tauri.handle('mobile_account', ({ request }) => {
    const { action, change } = request as { action: string, change: Change }
    actions.push(action)
    if (action === 'security') {
      actions.push(change.kind)
      return change.kind === 'summary'
        ? accountSummary()
        : { signOut: true }
    }
    if (action === 'register')
      return { accountId: 'user', handle: 'local-reference', email }
    if (action === 'providers')
      return { apple: false, google: false }
    return null
  })
  tauri.handle('revoke_session', () => null)
  tauri.handle('refresh_entitlement', () => ({
    sessionPhase: 'signedIn',
    fetchedAtMs: Date.now(),
  }))
  await page.route('https://console.geekfun.club/mobile-verification.html', route => route.fulfill({
    contentType: 'text/html',
    body: '<script>addEventListener("message", e => e.ports[0].postMessage({status:"verified",token:"test"}))</script>',
  }))
  await page.goto('/connections')
  await page.getByTitle('Log in with Geekfun').tap()
  await page.getByRole('menuitem', { name: 'Log in', exact: true }).tap()
  const sheet = page.locator('.account-sheet')
  const submit = sheet.locator('button[type=submit]')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText('Sign in with Google')).toHaveCount(0)
  await sheet.locator('input[name=email]').fill(email)
  await sheet.getByRole('button', { name: 'Privacy Policy' }).tap()
  await expect.poll(() => documents[0]).toEqual({ document: 'privacy', locale: 'en-US' })
  await expect(sheet.locator('input[name=email]')).toHaveValue(email)
  await sheet.getByText('Forgot password?').tap()
  await submit.tap()
  await expect(sheet.getByRole('status')).toContainText('reset link')
  await sheet.getByText('Use email code').tap()
  await expect(sheet.locator('input[name=code]')).toBeVisible()
  await sheet.getByText('Create account', { exact: true }).tap()
  await sheet.getByRole('button', { name: 'Terms of Service' }).tap()
  await expect.poll(() => documents[1]).toEqual({ document: 'terms', locale: 'en-US' })
  await expect(sheet.getByRole('checkbox')).not.toBeChecked()
  await sheet.getByText('Send code').tap()
  await sheet.locator('input[name=code]').fill('123456')
  await sheet.locator('input[name=password]').fill('sample-password')
  await expect(submit).toBeDisabled()
  await sheet.getByRole('checkbox').check()
  await submit.tap()
  await expect(sheet).toBeHidden()
  await expect(page.getByTitle(email)).toBeVisible()
  await resizeTablet(page)
  await page.getByTitle(email).tap()
  await page.getByRole('menuitem', { name: 'GEEKFUN account' }).tap()
  await sheet.getByRole('button', { name: 'Privacy Policy' }).tap()
  await expect.poll(() => documents[2]).toEqual({ document: 'privacy', locale: 'en-US' })
  expect(actions).not.toContain('legal')
  await sheet.getByText('Delete account', { exact: true }).tap()
  await sheet.locator('input[name=password]').fill('sample-password')
  await expect(submit).toBeDisabled()
  await sheet.getByRole('checkbox').check()
  await submit.tap()
  await expect(sheet.getByRole('status')).toContainText('Account deleted')
  expect(removed).toEqual({ owner: 'user', action: 'remove', value: '' })
  await expect(page.getByTitle('Log in with Geekfun')).toBeVisible()
  expect(actions).toEqual(expect.arrayContaining([
    'restore',
    'providers',
    'reset',
    'code',
    'register',
    'delete',
  ]))
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('local-reference')
})

test('mobile account device controls never revoke this device or release seats on sign out', async ({ page, tauri }) => {
  const changes: Change[] = []
  const { sheet, tap, fill, submit } = await openSecurity(page, tauri, (change) => {
    changes.push(change)
    return { signOut: false }
  })
  await tap('Manage devices')
  await expect(sheet.getByText('This device')).toBeVisible()
  await expect(sheet.getByText('Log out')).toHaveCount(1)
  for (const label of ['Log out', 'Deactivate', 'Sign out other devices']) {
    await tap(label)
    await fill('password')
    await submit.tap()
    await expect(sheet.getByRole('status')).toHaveText('Changes saved.')
  }
  const proof = { method: 'password', password: 'test-password' }
  expect(changes).toEqual([
    { kind: 'revoke-mobile', proof, activationId: 'target' },
    {
      kind: 'revoke-desktop',
      proof,
      deviceId: 'desk',
      revision: null,
    },
    { kind: 'logout-others', proof },
  ])
  await sheet.getByRole('button', { name: 'Back', exact: true }).tap()
  await expect(sheet.getByText('sample@example.com')).toBeVisible()
})

test('mobile account merge requires two proofs, a valid preview and explicit confirmation', async ({ page, tauri }) => {
  const changes: Change[] = []
  const side = {
    methods: ['google'],
    desktop: 1,
    mobile: 1,
    subscriptions: [],
    trials: [],
    cloudObjects: 0,
  }
  const { sheet, tap, fill, submit } = await openSecurity(page, tauri, (change) => {
    changes.push(change)
    if (change.kind === 'merge') {
      return {
        keep: { ...side, email: 's***@example.com' },
        remove: {
          ...side,
          email: 'a***@example.com',
          methods: ['apple'],
        },
        reason: changes.length === 1
          ? 'bothHaveHistory'
          : null,
        confirmation: changes.length === 1
          ? null
          : 'preview',
      }
    }
    if (change.kind === 'confirm-merge' && changes.filter(c => c.kind === 'confirm-merge').length === 1)
      throw new Error('4013')
    return { signOut: change.kind === 'confirm-merge' }
  })
  await resizeTablet(page)
  for (const attempt of [
    'blocked',
    'cancel',
    'expired',
    'confirm',
  ]) {
    await tap('Merge accounts')
    await fill('password')
    await sheet.getByRole('button', { name: 'Apple', exact: true }).tap()
    await submit.tap()
    await expect(sheet.getByText(/Close · a\*\*\*/)).toBeVisible()
    if (attempt === 'blocked') {
      await expect(sheet.getByRole('alert')).toContainText('billing or trial')
      await expect(submit).toHaveCount(0)
    }
    else {
      await expect(submit).toBeDisabled()
    }
    if (attempt === 'confirm' || attempt === 'expired') {
      await sheet.getByRole('checkbox').check()
      await submit.tap()
      if (attempt === 'expired') {
        await expect(sheet.getByRole('alert')).toContainText('no longer valid')
        await expect(sheet.getByRole('checkbox')).toHaveCount(0)
        await expect(sheet.locator('input[name=password]')).toHaveValue('')
        await tap('Cancel')
      }
    }
    else {
      await tap('Cancel')
    }
  }
  await expect(sheet.getByRole('status')).toContainText('sign in again')
  expect(changes.map(c => c.kind)).toEqual([
    'merge',
    'merge',
    'cancel-merge',
    'merge',
    'confirm-merge',
    'cancel-merge',
    'merge',
    'confirm-merge',
  ])
  expect(changes[0]).toEqual({
    kind: 'merge',
    proof: { method: 'password', password: 'test-password' },
    other: { method: 'apple' },
  })
  expect(changes.at(-1)).toEqual({ kind: 'confirm-merge', confirmation: 'preview' })
})

test('mobile account verifies email with a separate code and clears credentials', async ({ page, tauri }) => {
  const changes: Change[] = []
  const { sheet, tap, fill, submit } = await openSecurity(page, tauri, (change) => {
    changes.push(change)
    if (change.kind === 'email')
      return { challenge: 'challenge-reference' }
    if (change.code === '111111')
      throw new Error('4022')
    return { signOut: true }
  })
  await tap('Verify or change email')
  await fill('password')
  await fill('new-email', 'updated@example.com')
  await submit.tap()
  await expect(sheet.locator('input[type=password]')).toHaveCount(0)
  await fill('code', '111111')
  await submit.tap()
  await expect(sheet.getByRole('alert')).toBeVisible()
  await fill('code', '123456')
  await submit.tap()
  await expect(sheet.getByRole('status')).toContainText('sign in again')
  expect(changes.at(-1)).toEqual({ kind: 'verify-email', challenge: 'challenge-reference', code: '123456' })
})

test('mobile account protects the last sign-in method and requires verified email to add a password', async ({ page, tauri }) => {
  const { sheet } = await openSecurity(page, tauri, () => null, {
    ...accountSummary(),
    verified: false,
    methods: ['apple'],
  })
  await expect(sheet.getByRole('button', { name: /Apple.*another sign-in method/ })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: /Set password/ })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: /Link Google/ })).toBeEnabled()
})

for (const [label, result] of [
  [
    'Link Apple',
    { kind: 'link', provider: 'apple' },
  ],
  [
    'Unlink Google',
    { kind: 'unlink', provider: 'google' },
  ],
  [
    'Change password',
    { kind: 'password', password: 'new-password' },
  ],
] as const) {
  test(`mobile account reauthenticates before ${label}`, async ({ page, tauri }) => {
    const changes: Change[] = []
    const { tap, fill, submit, sheet } = await openSecurity(page, tauri, (change) => {
      changes.push(change)
      return { signOut: true }
    })
    await tap(label)
    await fill('password')
    if (result.kind === 'password') {
      await fill('new-password', 'new-password')
      await fill('repeat', 'wrong-password')
      await expect(submit).toBeDisabled()
      await fill('repeat', 'new-password')
    }
    await submit.tap()
    await expect(sheet.getByRole('status')).toContainText('sign in again')
    expect(changes).toEqual([
      {
        ...result,
        proof: { method: 'password', password: 'test-password' },
      },
    ])
  })
}

test('mobile account rejects repeat submissions and returns to login after remote sign-out', async ({ page, tauri }) => {
  let calls = 0
  let release = () => {}
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const { tap, sheet, fill, submit } = await openSecurity(page, tauri, async () => {
    calls++
    await pending
    throw new Error('SESSION_REJECTED')
  })
  await tap('Manage devices')
  await tap('Sign out other devices')
  await fill('password')
  await submit.tap()
  await expect(submit).toBeDisabled()
  await sheet.locator('form').dispatchEvent('submit')
  release()
  await expect(sheet.getByRole('status')).toContainText('session expired')
  await expect(sheet.locator('input[name=password]')).toHaveValue('')
  expect(calls).toBe(1)
})

test('mobile account shows the replacement device after stale selection and requires a fresh proof', async ({ page, tauri }) => {
  const summary = accountSummary()
  const attempts: Change[] = []
  const { tap, sheet, submit, fill } = await openSecurity(page, tauri, (change) => {
    attempts.push(change)
    summary.access.mobile.tablet = { ...summary.access.mobile.tablet, model: 'Replacement', activationId: 'new-target' }
    throw new Error('5045')
  }, summary)
  await tap('Manage devices')
  await tap('Log out')
  await fill('password')
  await submit.tap()
  await expect(sheet.getByRole('alert')).toContainText('device list changed')
  await sheet.getByRole('button', { name: 'Back', exact: true }).tap()
  await expect(sheet.getByText(/Replacement/)).toBeVisible()
  await tap('Log out')
  await expect(sheet.locator('input[name=password]')).toHaveValue('')
  expect(attempts).toHaveLength(1)
})

test('touch executes only the marked statement and honors a selection from the toolbar', async ({ page, tauri }) => {
  const calls: string[] = []
  tauri.handle('execute_query', (args) => {
    calls.push(String(args.sql).trim().replace(/;$/, ''))
    return {
      status: 'success',
      data: {
        columns: ['id'],
        columnTypes: ['int'],
        rows: [
          { id: calls.length },
        ],
      },
    }
  })
  await resizeTablet(page)
  await openWorkspace(page)
  await newQuery(page, 'SELECT 12;')
  const editor = page.locator('.sql-editor-container')
  await page.keyboard.press('End')
  await page.keyboard.insertText('\nSELECT 34;')
  const markers = editor.locator('.sql-execute-decoration')
  await expect(markers).toHaveCount(2)
  await markers.first().tap()
  await expect.poll(() => calls).toEqual(['SELECT 12'])
  const run = page.getByRole('button', { name: 'Execute', exact: true })
  await expect(run).toBeEnabled()
  await editor.locator('.view-line').nth(1).tap()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await run.tap()
  await expect.poll(() => calls).toEqual(['SELECT 12', 'SELECT 34'])
  await expect(run).toBeEnabled()
  await editor.locator('.view-line').first().tap()
  await page.keyboard.press('Meta+Enter')
  await expect.poll(() => calls).toEqual(['SELECT 12', 'SELECT 34', 'SELECT 12'])
})

test('pasting multiple lines preserves their order in the selected SQL', async ({ page, tauri }) => {
  const calls: string[] = []
  tauri.handle('execute_query', (args) => {
    calls.push(String(args.sql))
    return {
      status: 'success',
      data: { columns: [], columnTypes: [], rows: [] },
    }
  })
  await resizeTablet(page)
  await openWorkspace(page)
  await newQuery(page, 'SELECT 0;')
  await page.keyboard.press('ControlOrMeta+A')
  const text = Array.from({ length: 18 }, (_, i) => `SELECT ${i + 1};`).join('\n')
  await page.locator('.sql-editor-container :focus').evaluate((input, value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, text)
  await page.keyboard.press('ControlOrMeta+A')
  await page.getByRole('button', { name: 'Execute', exact: true }).tap()
  await expect.poll(() => calls).toEqual([text])
})

test('a long press extends across tokens and executes only the dragged text', async ({ page, tauri }) => {
  const calls: string[] = []
  tauri.handle('execute_query', (args) => {
    calls.push(String(args.sql))
    return {
      status: 'success',
      data: { columns: [], columnTypes: [], rows: [] },
    }
  })
  await resizeTablet(page)
  await openWorkspace(page)
  await newQuery(page, 'SELECT 12345 FROM orders;')
  const editor = page.locator('.sql-editor-container')
  const line = editor.locator('.view-line').first()
  const [start, end] = await line.evaluate((row) => {
    const at = (offset: number) => {
      const nodes = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      let remaining = offset
      while (nodes.nextNode()) {
        const node = nodes.currentNode
        const length = node.textContent?.length ?? 0
        if (remaining <= length) {
          const range = document.createRange()
          range.setStart(node, remaining)
          range.collapse(true)
          const rect = range.getBoundingClientRect()
          return { x: rect.left, y: rect.top + rect.height / 2 }
        }
        remaining -= length
      }
      throw new Error('Character outside the rendered query')
    }
    return [
      at(2),
      at('SELECT 12345'.length),
    ]
  })
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [start],
    })
    await expect(editor.locator('.dragging-selection')).toHaveCount(1)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [end],
    })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(editor.locator('.editor-selection-grip:visible')).toHaveCount(2)
    expect(calls).toEqual([])
    await page.getByRole('button', { name: 'Execute', exact: true }).tap()
    await expect.poll(() => calls).toEqual(['SELECT 12345'])
  }
  finally {
    await session.detach()
  }
})

for (const tablet of [false, true]) {
  test(`HarmonyOS ${tablet ? 'tablet' : 'phone'} uses mobile checkout and restores shared access`, async ({ page, tauri }) => {
    if (tablet)
      await resizeTablet(page)
    tauri.handle('ohos_handheld', () => true)
    tauri.handle('set_ohos_window_theme', () => null)
    const actions: string[] = []
    tauri.handle('huawei_billing', ({ request, handle }) => {
      expect(handle).toBe('local-reference')
      const { action, sku } = request as { action: string, sku?: string }
      actions.push(action)
      if (action === 'products') {
        return {
          products: [
            { sku: 'month', period: 'month', price: '¥19.90' },
          ],
        }
      }
      if (action === 'buy') {
        expect(sku).toBe('month')
        return { state: 'cancelled' }
      }
      return {
        state: action === 'restore'
          ? 'verified'
          : 'empty',
      }
    })
    const { sheet, tap } = await openSecurity(page, tauri, () => null, accountSummary(), true)
    await expect(page.locator('html')).toHaveClass(/touch-app/)
    await expect(page.locator('html')).toHaveClass(/ohos-app/)
    const bar = page.locator('.app-main-bar').first()
    await expect(bar).toBeAttached()
    expect(await bar.evaluate(node => Number.parseFloat(getComputedStyle(node).paddingInlineEnd))).toBeLessThan(48)
    await expect(sheet.getByRole('button', { name: 'Restore purchases' })).toHaveCount(0)
    await tap('View subscriptions')
    await expect(sheet.getByText(/Renews automatically/)).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Terms of Service', exact: true })).toHaveCount(1)
    await expect(sheet.getByRole('button', { name: 'Privacy Policy', exact: true })).toHaveCount(1)
    await tap('¥19.90 per month')
    await expect(sheet.getByText('Purchase canceled.')).toBeVisible()
    tauri.handle('refresh_entitlement', () => ({
      ultimateActive: true,
      cloudExpiresAt: '2099-01-01',
      billing: {
        kind: 'subscription',
        huawei: true,
        trial: false,
        renews: true,
        until: '2099-01-01',
      },
      cached: false,
      sessionPhase: 'signedIn',
      fetchedAtMs: Date.now(),
    }))
    await tap('Restore purchases')
    await expect(sheet.getByText('Auto-renewal is on.')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Restore purchases' })).toHaveCount(0)
    expect(actions).toEqual(expect.arrayContaining(['resume', 'products', 'buy', 'restore']))
    tauri.handle('refresh_entitlement', () => ({
      localUltimate: true,
      versionLocked: true,
      ultimateActive: false,
      cloudExpiresAt: null,
      cached: false,
      sessionPhase: 'signedIn',
      fetchedAtMs: Date.now(),
    }))
    await page.evaluate(() => window.dispatchEvent(new Event('sqlkit-foreground')))
    await expect(sheet.getByText('Ultimate · Local only', { exact: true })).toBeVisible()
    await expect(sheet.getByText('Local features still work in this version.')).toBeVisible()
    await expect(sheet.getByRole('button', { name: /Restore purchases|Manage subscription/ })).toHaveCount(0)
    await expect(sheet.getByText('Auto-renewal is on.')).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Privacy Policy', exact: true })).toHaveCount(1)
    await expect(sheet.getByRole('button', { name: 'View subscriptions' })).toBeVisible()
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('local-reference')
  })
}

test('HarmonyOS phone uses the touch query toolbar without desktop window controls', async ({ page, tauri }) => {
  tauri.handle('ohos_handheld', () => true)
  tauri.handle('set_ohos_window_theme', () => null)
  tauri.handle('huawei_billing', () => ({ state: 'empty' }))
  await page.goto('/connections?ohos')
  await page.getByRole('heading', { name: warehouse.name }).tap()
  const toolbar = page.locator('.query-command-row')
  await expect(toolbar).toBeVisible()
  await expect(toolbar).not.toHaveClass(/query-command-row--ohos/)
  await expect(page.locator('.query-tabs')).toBeVisible()
})
test(workspaceSyncVisible ? 'mobile workspace previews a profile, syncs ciphertext and unlocks the local cache' : 'mobile accounts hide workspace setup when unavailable', async ({ page, tauri }) => {
  let space: Record<string, unknown> | null = null
  const records: Record<string, unknown>[] = []
  tauri.handle('workspace_sync', ({ payload, refresh, access }) => {
    expect([access, refresh]).toEqual(['local-reference', 'local-reference'])
    const p = payload as Record<string, unknown>
    if (p.action === 'status')
      return { space, cloudExpiresAt: 'active' }
    if (p.action === 'create') {
      space = { keyCheck: p.keyCheck, spaceId: p.spaceId, cursor: 0 }
      return { space }
    }
    if (p.action === 'put') {
      for (const change of p.changes as Record<string, unknown>[]) {
        records.push({
          ...change,
          cursor: records.length + 1,
          createdAt: new Date().toISOString(),
        })
      }
      return {}
    }
    if (p.action === 'pull') {
      return {
        cursor: records.length,
        records: records.slice(Number(p.cursor)),
        more: false,
        reset: false,
      }
    }
    throw new Error('unexpected workspace action')
  })
  const { sheet, tap } = await openSecurity(page, tauri, () => null)
  const sync = sheet.locator('.workspace-sync')
  await expect(sheet.getByText('Restore purchases')).toHaveCount(0)
  if (!workspaceSyncVisible) {
    await expect(sync).toHaveCount(0)
    return
  }
  await tap('Encrypted workspace')
  await tap('Set up sync')
  const code = await sync.locator('textarea[readonly]').inputValue()
  expect(code).toHaveLength(43)
  await tap('I saved the code. Enable sync')
  await sync.getByRole('combobox', { name: 'Choose a local connection' }).selectOption(warehouse.id!)
  await tap('Preview connection')
  await expect(sync.locator('input').filter({ visible: true }).first()).toHaveValue(warehouse.name)
  expect(records).toHaveLength(0)
  await sync.getByRole('button', { name: 'Save', exact: true }).tap()
  await expect.poll(() => records.length).toBe(1)
  for (const secret of [warehouse.name, warehouse.host, code])
    expect(JSON.stringify(records)).not.toContain(secret)
  await expect(sync.getByText('Configure a local copy')).toBeVisible()
  await tap('Pause and lock')
  await expect(sync.getByText('Configure a local copy')).toHaveCount(0)
  await tap('Encrypted workspace')
  await sync.locator('input[type=password]').fill(code)
  await tap('Unlock')
  await expect(sync.getByText('Configure a local copy')).toBeVisible()
  expect(records).toHaveLength(1)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(code)
  await tap('Configure a local copy')
  const form = page.getByRole('dialog').filter({
    has: page.getByRole('tab', { name: 'Advanced' }),
  }).last()
  await expect(form).toBeVisible()
  await expect.poll(() => form.locator('input').evaluateAll(inputs => inputs.map(input => input.value))).toEqual(expect.arrayContaining([warehouse.name, warehouse.host]))
  await expect(form.locator('input[type=password]').first()).toHaveValue('')
  await form.getByRole('tab', { name: 'Advanced' }).tap()
  await expect(form).toContainText('SSH')
  await form.getByRole('button', { name: 'Back', exact: true }).tap()
  await expect(form).toBeHidden()
})

test(workspaceSyncVisible ? 'opens a recovered query as a private Monaco tab and removes it on lock' : 'mobile accounts hide workspace recovery when unavailable', async ({ page, tauri }) => {
  const code = recoveryCode()
  const spaceId = crypto.randomUUID()
  const cipher = vault(await openKey(code), 'user', spaceId)
  const keyCheck = await cipher.seal(recoveryCode())
  const header = {
    operationId: crypto.randomUUID(),
    objectId: crypto.randomUUID(),
    baseVersion: 0,
    deleted: false,
  }
  const text = 'SELECT 84132;'
  const item = {
    kind: 'query',
    name: 'Saved SQL',
    database: 'inventory',
    text,
  }
  const box = await cipher.seal({ schema: 1, item }, header)
  const row = {
    ...header,
    box,
    cursor: 1,
    createdAt: new Date().toISOString(),
  }
  tauri.handle('workspace_sync', ({ payload }) => {
    const { action, cursor } = payload as { action: string, cursor: number }
    if (action === 'status') {
      return {
        space: { spaceId, keyCheck, cursor: 1 },
        cloudExpiresAt: 'active',
      }
    }
    if (action === 'pull') {
      return {
        cursor: 1,
        records: cursor === 0
          ? [row]
          : [],
        more: false,
        reset: false,
      }
    }
    throw new Error('unexpected sync')
  })
  const { sheet, tap } = await openSecurity(page, tauri, () => null)
  const sync = sheet.locator('.workspace-sync')
  if (!workspaceSyncVisible) {
    await expect(sync).toHaveCount(0)
    return
  }
  await tap('Encrypted workspace')
  await sync.locator('input[type=password]').fill(code)
  await tap('Unlock')
  await sync.getByRole('combobox', { name: 'Choose a local connection' }).selectOption(warehouse.id!)
  await tap('Open a new tab on the selected connection')
  await expect(sheet).toBeHidden()
  const editor = page.locator('.sql-editor-container .view-line')
  await expect(editor).toHaveText(text)
  await expect(page.getByRole('tab', { name: warehouse.name, exact: true })).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('84132')
  await page.getByTitle('sample@example.com').tap()
  await page.getByRole('menuitem', { name: 'GEEKFUN account' }).tap()
  await tap('Encrypted workspace')
  await tap('Pause and lock')
  await expect(editor).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('84132')
})

for (const chinese of [false, true]) {
  test.describe(chinese ? 'Chinese dark account' : 'English light account', () => {
    test.use({
      locale: chinese ? 'zh-CN' : 'en-US',
      colorScheme: chinese ? 'dark' : 'light',
    })
    test('subscription and workspace actions fit a narrow phone', async ({ page, tauri }, info) => {
      tauri.handle('ohos_handheld', () => true)
      tauri.handle('set_ohos_window_theme', () => null)
      tauri.handle('huawei_billing', ({ request }) => (request as { action: string }).action === 'products'
        ? {
            products: [
              { sku: 'month', period: 'month', price: '¥19.90' },
              { sku: 'year', period: 'year', price: '¥199.00' },
            ],
          }
        : { state: 'empty' })
      tauri.handle('workspace_sync', () => ({ space: null, cloudExpiresAt: 'active' }))
      const { sheet, tap } = await openSecurity(page, tauri, () => null, accountSummary(), true)
      await tap(chinese ? '查看订阅方案' : 'View subscriptions')
      if (workspaceSyncVisible) {
        await tap(chinese ? '加密工作区' : 'Encrypted workspace')
        await expect(sheet.getByText(chinese ? '设置同步' : 'Set up sync')).toBeVisible()
      }
      else {
        await expect(sheet.locator('.workspace-sync')).toHaveCount(0)
      }
      await expect(sheet.getByText(/199.00/)).toBeVisible()
      await expect(sheet.getByText('Apple', { exact: true })).toHaveCount(0)
      await expect.poll(() => sheet.evaluate(panel => panel.scrollWidth - panel.clientWidth)).toBeLessThanOrEqual(1)
      await sheet.evaluate((panel) => {
        panel.scrollTop = 0
      })
      await page.screenshot({
        animations: 'disabled',
        path: info.outputPath('account.png'),
      })
    })
  })
}
