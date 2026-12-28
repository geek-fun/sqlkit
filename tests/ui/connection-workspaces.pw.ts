import type { Locator } from '@playwright/test'
import type { ServerConfig } from '../../src/datasources'
import { expect, test } from './fixtures/app'
import { demoConnection, ledger, setupConnections, warehouse } from './fixtures/connections'

// The title separator is a pseudo-element behind bar content so the selected connection tab can bridge it.
const expectTitleHairline = async (bar: Locator, expectedColor?: string) => {
  const separator = await bar.evaluate((element) => {
    const style = getComputedStyle(element, '::after')
    return {
      style: style.borderBottomStyle,
      width: style.borderBottomWidth,
      color: style.borderBottomColor,
    }
  })
  expect(separator.style).toBe('solid')
  expect(separator.width).toMatch(/^(?:0\.5|1)px$/)
  if (expectedColor)
    expect(separator.color).toBe(expectedColor)
}

test.beforeEach(({ tauri }) => setupConnections(tauri))

for (const platform of ['macos', 'ohos']) {
  test(`${platform} keeps New Connection floating while the cards scroll`, async ({ page, tauri }) => {
    await page.setViewportSize({ width: 960, height: 600 })
    await page.addInitScript((platform) => {
      Object.assign(window, {
        isTauri: true,
        __TAURI_OS_PLUGIN_INTERNALS__: { platform },
      })
    }, platform)
    if (platform === 'ohos')
      tauri.handle('ohos_session', () => null)
    tauri.handle('set_ohos_window_theme', () => null)
    tauri.handle('detect_system_proxy', () => null)
    tauri.handle('get_ai_permissions', () => ({ connection_permissions: {}, permission_defaults: {} }))
    tauri.handle('list_connections', () => Array.from({ length: 18 }, (_, i) => ({
      ...warehouse,
      id: `db-${i}`,
      name: `Database ${i}`,
    })))
    await page.goto('/connections')
    const workspace = page.locator('.connections-workspace')
    const add = workspace.getByRole('button', { name: 'Add New Connection', exact: true })
    const ssh = workspace.getByRole('button', { name: 'Add SSH Profile', exact: true })
    await expect(workspace.getByRole('heading', { name: 'Database 17' })).toBeVisible()
    await expect(workspace.locator('.section-actions').getByRole('button', { name: /^Add / })).toHaveCount(0)
    await expect(add).toHaveCount(1)
    await expect(ssh).toHaveCount(1)
    const frame = await workspace.boundingBox()
    const start = await add.boundingBox()
    expect(start!.x + start!.width).toBeCloseTo(frame!.x + frame!.width - 24)
    expect(start!.y + start!.height).toBeCloseTo(frame!.y + frame!.height - 24)
    const lastCard = workspace.getByRole('region', { name: 'Saved Connections' }).locator('.ui-pressable.border-dashed')
    await expect(lastCard).not.toBeInViewport()
    await lastCard.evaluate(card => card.scrollIntoView({ block: 'start' }))
    await expect(lastCard).toBeInViewport({ ratio: 1 })
    expect(await add.boundingBox()).toEqual(start)
    const end = await lastCard.boundingBox()
    expect(end!.y + end!.height).toBeLessThan(start!.y)
    await add.click()
    const form = page.getByRole('dialog', { name: 'New Connection' })
    await expect(form).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(form).toBeHidden()
    await expect(add).toBeFocused()
    await workspace.getByText('Add New Connection', { exact: true }).click()
    await expect(form).toBeVisible()
  })
}

test('keeps the workspace frame and page titles consistent across navigation', async ({ page, tauri }) => {
  tauri.handle('plugin:app|version', () => '1.0.0')
  await page.setViewportSize({ width: 900, height: 640 })
  await page.goto('/connections')
  const navRail = page.getByRole('complementary')
  const titlebar = page.getByRole('banner')
  const pane = page.getByRole('main')
  const expectShell = async (title: string) => {
    const heading = titlebar.getByRole('heading', { name: title, exact: true })
    await expect(heading).toBeInViewport()
    const [railBounds, paneBounds, barBounds, titleBounds] = await Promise.all([
      navRail.boundingBox(),
      pane.boundingBox(),
      titlebar.boundingBox(),
      heading.boundingBox(),
    ])
    expect(railBounds!.y).toBe(0)
    expect(railBounds!.width).toBe(52)
    expect(paneBounds!.x).toBe(52)
    expect(paneBounds!.y).toBe(0)
    expect(paneBounds!.x + paneBounds!.width).toBe(900)
    expect(barBounds!.x).toBe(paneBounds!.x)
    expect(barBounds!.y).toBe(0)
    expect(barBounds!.height).toBe(40)
    expect(titleBounds!.x).toBeGreaterThan(paneBounds!.x)
    expect(titleBounds!.y).toBeGreaterThanOrEqual(0)
    expect(titleBounds!.y + titleBounds!.height).toBeLessThanOrEqual(40)
    await expect(navRail).toHaveCSS('border-right-style', 'solid')
    await expect(navRail).toHaveCSS('border-right-width', /^(?:0\.5|1)px$/)
    await expect(navRail).not.toHaveCSS('border-right-color', 'rgba(0, 0, 0, 0)')
    await expect(navRail.getByRole('button', { name: title, exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(navRail.locator('> div').nth(1)).toHaveCSS('border-bottom-width', '0px')
    await expect(navRail.locator('> div').last()).toHaveCSS('border-top-width', '0px')
    const dividerColor = await navRail.evaluate(rail => getComputedStyle(rail).borderRightColor)
    await expectTitleHairline(titlebar, dividerColor)
    await expect(pane).toHaveCSS('border-top-left-radius', '8px')
  }

  await expectShell('Connections')
  await expect(titlebar.getByRole('searchbox')).toHaveCount(0)
  await expect(titlebar.getByRole('button', { name: 'Tasks', exact: true })).toBeVisible()

  for (const [buttonName, title] of [
    ['Queries', 'Queries'],
    ['History', 'History'],
    ['Settings', 'Settings'],
  ]) {
    await page.getByRole('button', { name: buttonName, exact: true }).click()
    await expectShell(title)
  }
})

test('filters SSH profiles and saved connections independently', async ({ page, tauri }) => {
  tauri.handle('list_ssh_profiles', () => [
    {
      id: 'staging',
      name: 'Staging Profile',
      host: 'staging-edge.invalid',
      port: 22,
      username: 'reader',
    },
    {
      id: 'production',
      name: 'Production Profile',
      host: 'prod-edge.invalid',
      port: 2222,
      username: 'reader',
    },
  ])
  await page.goto('/connections')
  const workspace = page.getByRole('main')
  const profileSearch = workspace.getByRole('searchbox', { name: 'Search SSH profiles...' })
  const connectionSearch = workspace.getByRole('searchbox', { name: 'Search connections...' })
  const staging = workspace.getByRole('button', { name: /^Staging Profile/ })
  const production = workspace.getByRole('button', { name: /^Production Profile/ })
  const warehouseCard = workspace.getByRole('heading', { name: warehouse.name })
  const ledgerCard = workspace.getByRole('heading', { name: ledger.name })

  const sections = workspace.getByRole('heading', { name: /^(SSH Profiles|Saved Connections)$/ })
  await expect(sections).toHaveText(['SSH Profiles', 'Saved Connections'])
  await expect(staging).toBeVisible()
  await expect(staging.getByRole('button', { name: 'Edit Staging Profile', exact: true })).toBeVisible()
  await expect(staging.getByRole('button', { name: 'Delete Staging Profile', exact: true })).toBeVisible()
  await expect(production).toBeVisible()
  await expect(warehouseCard).toBeVisible()
  await expect(ledgerCard).toBeVisible()

  await profileSearch.fill(' PROD-EDGE.invalid:2222 ')
  await expect(production).toBeVisible()
  await expect(staging).toHaveCount(0)
  await expect(warehouseCard).toBeVisible()
  await expect(ledgerCard).toBeVisible()

  await connectionSearch.fill(' local warehouse ')
  await expect(warehouseCard).toBeVisible()
  await expect(ledgerCard).toHaveCount(0)
  await expect(production).toBeVisible()
  await expect(staging).toHaveCount(0)

  await profileSearch.fill('missing profile')
  await expect(workspace.getByText('No SSH profiles match your search.')).toBeVisible()
  await profileSearch.clear()
  await expect(staging).toBeVisible()
  await expect(ledgerCard).toHaveCount(0)
  await connectionSearch.clear()
  await expect(ledgerCard).toBeVisible()
})

test('restores each tree, active child tab, and table view when switching connections', async ({ page, tauri }) => {
  const attempts: string[] = []
  tauri.handle('connect_server', ({ config }) => {
    const { id, database } = config as ServerConfig
    attempts.push(id!)
    return { is_connected: true, current_database: database }
  })

  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  const warehouseTab = page.getByRole('tab', { name: warehouse.name })
  const ledgerTab = page.getByRole('tab', { name: ledger.name })
  const databaseSelector = page.getByRole('combobox', { name: 'Select database' })
  await expect(warehouseTab).toHaveAttribute('aria-selected', 'true')
  await expect(databaseSelector).toHaveText('inventory')
  await expect(page.getByRole('button', { name: 'Select connection', exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: 'orders', exact: true }).dblclick()
  await expect(page.getByRole('button', { name: 'Data', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Schema', exact: true }).click()
  await databaseSelector.click()
  await expect(page.getByRole('option', { name: 'accounting', exact: true })).toHaveCount(0)
  const databaseSearch = page.getByPlaceholder('Search databases...')
  await databaseSearch.fill('arch')
  await expect(page.getByRole('option', { name: 'inventory', exact: true })).toHaveCount(0)
  await databaseSearch.press('ArrowDown')
  await databaseSearch.press('Enter')
  await expect(databaseSelector).toHaveText('archive')
  await expect(page.getByRole('button', { name: 'archived_orders', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'inventory', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Schema', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await page.locator('.query-tabs').getByRole('button', { name: 'New query', exact: true }).click()
  await expect(page.getByText('/ archive', { exact: true })).toBeVisible()
  await page.locator('.query-tabs').getByText('orders', { exact: true }).click()

  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await page.getByRole('heading', { name: ledger.name }).dblclick()
  await expect(ledgerTab).toHaveAttribute('aria-selected', 'true')
  await expect(warehouseTab.locator('..')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.getByRole('button', { name: 'payments', exact: true })).toBeVisible()
  await expect(databaseSelector).toHaveText('accounting')
  await databaseSelector.click()
  await expect(page.getByRole('option', { name: 'archive', exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: 'accounting', exact: true }).click()
  await expect(databaseSelector).toHaveText('accounting')
  await expect(page.getByRole('button', { name: 'orders', exact: true })).toHaveCount(0)
  await expect(page.locator('.query-tabs').getByText('orders', { exact: true })).toHaveCount(0)

  await ledgerTab.press('ArrowLeft')
  await expect(warehouseTab).toBeFocused()
  await expect(databaseSelector).toHaveText('archive')
  await expect(page.getByRole('button', { name: 'archive', exact: true })).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('button', { name: 'Schema', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await databaseSelector.click()
  await page.getByRole('option', { name: 'All Databases', exact: true }).click()
  await expect(page.getByRole('button', { name: 'inventory', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'archive', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await expect(warehouseTab).toHaveCount(1)
  await expect(warehouseTab).toHaveAttribute('aria-selected', 'true')
  expect(attempts).toEqual([warehouse.id, ledger.id])

  await page.getByRole('button', { name: `Close ${warehouse.name}` }).click()
  await expect(warehouseTab).toHaveCount(0)
  await expect(ledgerTab).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await expect(warehouseTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Schema', exact: true })).toHaveCount(0)
  expect(attempts).toEqual([warehouse.id, ledger.id])
})

test('prioritizes attached scripts, keeps execution scoped, and protects unsaved workspace tabs', async ({ page, tauri }, testInfo) => {
  const executed: Record<string, unknown>[] = []
  tauri.handle('execute_query', (args) => {
    executed.push(args)
    return {
      status: 'success',
      data: {
        columns: ['id'],
        columnTypes: ['int'],
        rows: [
          { id: 1 },
        ],
      },
    }
  })
  tauri.handle('analyze_sql_editability_command', () => ({ editable: false }))
  const saves: Record<string, unknown>[] = []
  tauri.handle('save_query_file', (args) => {
    saves.push(args)
    return { success: true, file_path: '/queries/new-draft.sql' }
  })
  const metadataWrites: Record<string, unknown>[] = []
  tauri.handle('save_query_metadata', (args) => {
    metadataWrites.push(args)
    return null
  })

  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await page.getByRole('button', { name: 'Saved Queries', exact: true }).click()
  await expect(page.locator('[title$=".sql"]')).toHaveText(['inventory.sql', 'balances.sql', 'scratch.sql'])

  // Switch to All Databases to browse archive alongside inventory in the tree.
  await page.getByRole('combobox', { name: 'Select database' }).click()
  await page.getByRole('option', { name: 'All Databases', exact: true }).click()
  await page.getByRole('button', { name: 'Database actions · archive' }).focus()
  await page.getByRole('button', { name: 'Database actions · archive' }).click()
  await page.getByRole('menuitem', { name: 'New Query', exact: true }).click()
  const editor = page.locator('.sql-editor-container')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('SELECT 1 AS id;')
  await page.getByRole('button', { name: 'inventory', exact: true }).click()
  await expect(page.getByText('/ archive', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Execute', exact: true }).click()
  await expect.poll(() => executed).toEqual([
    { connectionId: warehouse.id, database: 'archive', sql: 'SELECT 1 AS id;' },
  ])
  await expect(page.locator('.query-result-panel').getByText('1', { exact: true }).first()).toBeVisible()

  await page.getByText('balances.sql', { exact: true }).dblclick()
  const ledgerTab = page.getByRole('tab', { name: ledger.name })
  await expect(ledgerTab).toHaveAttribute('aria-selected', 'true')
  await expect(ledgerTab).toHaveAccessibleDescription('Disconnected')
  await expect(ledgerTab.locator('img')).toHaveCSS('filter', 'grayscale(1)')
  await expect(editor.locator('.view-line')).toHaveText('SELECT 10 AS balance;')
  const reconnect = page.getByRole('button', { name: 'Reconnect', exact: true })
  const offlineCard = page.locator('.disconnected-workspace-card')
  await expect(page.getByText('Databases', { exact: true })).toHaveCount(0)
  await expect(offlineCard.getByText(ledger.name, { exact: true })).toBeVisible()
  await expect(offlineCard.getByText('database.invalid:5432/accounting', { exact: true })).toBeVisible()
  await expect(offlineCard.getByText('POSTGRESQL', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Disconnected' })).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('combobox', { name: 'Select database' })).toHaveCount(0)
  await expect(page.getByText('Reconnect to browse databases and run queries.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reload database list' })).toHaveCount(0)
  await expect(reconnect).toBeInViewport({ ratio: 1 })
  const [cardBounds, reconnectBounds] = await Promise.all([
    offlineCard.boundingBox(),
    reconnect.boundingBox(),
  ])
  expect(cardBounds!.x + cardBounds!.width - (reconnectBounds!.x + reconnectBounds!.width)).toBeLessThanOrEqual(16)
  expect(reconnectBounds!.x - cardBounds!.x).toBeGreaterThan(24)
  await expect(page.getByRole('button', { name: 'Execute', exact: true })).toBeDisabled()

  const desktop = page.viewportSize()!
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('theme', 'light')
  await page.screenshot({
    animations: 'disabled',
    path: testInfo.outputPath('offline-light.png'),
  })
  await page.setViewportSize({ width: 920, height: 360 })
  const queryTab = page.locator('.query-tabs .tab-item').filter({ hasText: 'balances.sql' })
  // Read the tab colors as soon as the app applies the system theme.
  const themeChange = await queryTab.evaluateHandle(tab => ({
    colors: new Promise<{ tab: string[], workspace: string[] }>((resolve) => {
      const observer = new MutationObserver(() => {
        observer.disconnect()
        const palette = document.createElement('span')
        palette.className = 'hidden bg-background text-foreground'
        document.body.append(palette)
        const tabStyle = getComputedStyle(tab)
        const workspaceStyle = getComputedStyle(palette)
        resolve({
          tab: [tabStyle.backgroundColor, tabStyle.color],
          workspace: [workspaceStyle.backgroundColor, workspaceStyle.color],
        })
        palette.remove()
      })
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['theme'],
      })
    }),
  }))
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('theme', 'dark')
  const colors = await themeChange.evaluate(frame => frame.colors)
  await themeChange.dispose()
  expect(colors.tab).toEqual(colors.workspace)
  await expect(queryTab.getByRole('button', { name: 'Close', exact: true })).toHaveCSS('opacity', '1')
  await expect(page.getByRole('button', { name: 'Saved Queries', exact: true })).toBeInViewport({ ratio: 1 })
  await expect(reconnect).toBeInViewport({ ratio: 1 })
  await page.screenshot({
    animations: 'disabled',
    path: testInfo.outputPath('offline-compact-dark.png'),
  })

  let rejectAttempt!: (error: Error) => void
  tauri.handle('connect_server', () => new Promise((_, reject) => {
    rejectAttempt = reject
  }))
  await reconnect.press('Enter')
  await expect(page.getByRole('heading', { name: 'Reconnecting...' })).toBeVisible()
  await expect(reconnect).toBeDisabled()
  await expect.poll(() => Boolean(rejectAttempt)).toBe(true)
  rejectAttempt(new Error('Connection timed out'))
  await expect(page.getByRole('heading', { name: 'Connection failed' })).toBeVisible()
  await expect(reconnect).toBeEnabled()
  await expect(reconnect).toBeFocused()

  await page.setViewportSize(desktop)
  tauri.handle('connect_server', ({ config }) => ({
    is_connected: true,
    current_database: (config as ServerConfig).database,
  }))
  await reconnect.press('Enter')
  await expect(ledgerTab).toHaveAccessibleDescription('Connected')
  await expect(ledgerTab.locator('img')).toHaveCSS('filter', 'none')
  await expect(reconnect).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Select database' })).toHaveText('accounting')
  await expect(page.getByRole('button', { name: 'Reload database list' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'payments', exact: true })).toBeVisible()
  await expect(page.locator('[title$=".sql"]').first()).toHaveText('balances.sql')

  const closeWarehouse = page.getByRole('button', { name: `Close ${warehouse.name}` })
  const closeDialog = page.getByRole('alertdialog')
  await closeWarehouse.focus()
  await closeWarehouse.click()
  await expect(closeDialog).toContainText(warehouse.name)
  await closeDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('tab', { name: warehouse.name })).toHaveCount(1)
  await closeWarehouse.focus()
  await closeWarehouse.click()
  await closeDialog.getByRole('button', { name: 'Save All and Close' }).click()
  await expect(page.getByRole('tab', { name: warehouse.name })).toHaveCount(0)
  await expect(ledgerTab).toHaveAttribute('aria-selected', 'true')
  expect(saves).toHaveLength(1)
  expect(saves[0]).toMatchObject({ content: 'SELECT 1 AS id;' })
  expect(metadataWrites[0]).toMatchObject({
    metadata: { connectionId: warehouse.id },
  })

  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText(' -- draft')
  await page.getByRole('button', { name: `Close ${ledger.name}` }).click()
  await closeDialog.getByRole('button', { name: 'Discard and Close' }).click()
  await expect(ledgerTab).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Saved Queries', exact: true })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('heading', { name: 'Queries', exact: true })).toBeVisible()
  await expectTitleHairline(page.getByRole('banner'))
  await expect(page.locator('.query-tabs').getByRole('button', { name: 'New query', exact: true })).toHaveCount(0)
  expect(saves).toHaveLength(1)
})

test('joins the connection tab to the workspace and adapts the table toolbar', async ({ page, tauri }, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 920 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await page.getByRole('button', { name: 'orders', exact: true }).dblclick()
  const savedQueries = page.getByRole('button', { name: 'Saved Queries', exact: true })
  await savedQueries.click()
  await page.getByText('balances.sql', { exact: true }).dblclick()
  await expect(page.getByRole('tab', { name: ledger.name })).toHaveAccessibleDescription('Disconnected')
  await page.getByRole('tab', { name: warehouse.name }).click()
  await savedQueries.click()
  await expect(page.getByText('ITEM-1000')).toBeVisible()
  await expect(page.getByRole('button', { name: 'AI Assistant' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tasks', exact: true })).toBeVisible()

  const navRail = page.getByRole('complementary')
  const workspaceTab = page.getByRole('tab', { name: warehouse.name }).locator('..')
  const offlineTab = page.getByRole('tab', { name: ledger.name }).locator('..')
  const workspacePanel = page.getByRole('tabpanel')
  const queryTabs = page.locator('.query-tabs')
  const leadingCap = page.locator('.workspace-leading-cap')

  const macControls = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  const expectWorkspaceAlignment = async () => {
    const [navBounds, mainBounds, tabBounds, offlineBounds, sidebarBounds, panelBounds] = await Promise.all([
      navRail.boundingBox(),
      page.getByRole('main').boundingBox(),
      workspaceTab.boundingBox(),
      offlineTab.boundingBox(),
      page.locator('.query-sidebar').boundingBox(),
      workspacePanel.boundingBox(),
    ])
    expect(mainBounds!.x).toBe(52)
    expect(mainBounds!.y).toBe(0)
    expect(tabBounds!.x).toBeCloseTo(macControls
      ? 52 + 36
      : navBounds!.x + navBounds!.width + 8)
    expect(tabBounds!.x + tabBounds!.width).toBeCloseTo(sidebarBounds!.x + sidebarBounds!.width, 1)
    expect(offlineBounds!.x).toBeCloseTo(tabBounds!.x + tabBounds!.width, 1)
    expect(tabBounds!.y + tabBounds!.height).toBeCloseTo(panelBounds!.y)
    await expect(workspaceTab).toHaveCSS('border-bottom-width', '0px')
    const dividerColor = await navRail.evaluate(rail => getComputedStyle(rail).borderRightColor)
    await expectTitleHairline(page.getByRole('banner'), dividerColor)
    await expect(navRail).toHaveCSS('border-right-style', 'solid')
    await expect(navRail).toHaveCSS('border-right-width', /^(?:0\.5|1)px$/)
    await expect(page.getByRole('main')).toHaveCSS('border-top-width', '0px')
    await expect(workspaceTab).toHaveCSS('border-top-style', 'solid')
    await expect(workspaceTab).toHaveCSS('border-top-color', dividerColor)
    await expect(offlineTab).toHaveCSS('border-top-width', '0px')
    await expect(offlineTab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const selectedTextColor = await workspaceTab.evaluate(tab => getComputedStyle(tab).color)
    await expect(offlineTab).not.toHaveCSS('color', selectedTextColor)
    const workspaceColor = await queryTabs.evaluate(tabs => getComputedStyle(tabs).backgroundColor)
    await expect(workspaceTab).toHaveCSS('background-color', workspaceColor)
    // The selected first tab extends across the title bar's leading clearance.
    const capBounds = (await leadingCap.boundingBox())!
    await expect(leadingCap).toHaveCSS('opacity', '1')
    expect(capBounds.x).toBeCloseTo(mainBounds!.x)
    expect(capBounds.x + capBounds.width).toBeCloseTo(tabBounds!.x)
    expect(capBounds.y).toBeCloseTo(tabBounds!.y)
    expect(capBounds.y + capBounds.height).toBeCloseTo(tabBounds!.y + tabBounds!.height)
    await expect(workspaceTab).toHaveCSS('border-left-width', '0px')
    await expect(workspaceTab).toHaveCSS('border-top-left-radius', '0px')
  }

  await expect(navRail).toHaveCSS('width', '52px')
  await expectWorkspaceAlignment()

  const view = page.getByRole('button', { name: 'Data', exact: true })
  const filters = page.getByRole('button', { name: 'Apply Filters', exact: true })
  const verticalGap = async () => Math.abs((await view.boundingBox())!.y - (await filters.boundingBox())!.y)
  await expect.poll(verticalGap).toBeLessThan(10)
  await page.screenshot({
    path: testInfo.outputPath('wide-dark.png'),
  })

  await page.setViewportSize({ width: 880, height: 720 })
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(verticalGap).toBeGreaterThan(20)
  await expect(filters).toBeInViewport()
  await expectWorkspaceAlignment()
  await page.getByRole('tab', { name: ledger.name }).hover()
  const hoveredLedgerBounds = (await offlineTab.boundingBox())!
  const panelBoundsAfterHover = (await workspacePanel.boundingBox())!
  expect(panelBoundsAfterHover.y - (hoveredLedgerBounds.y + hoveredLedgerBounds.height)).toBeLessThanOrEqual(1)
  await page.screenshot({
    animations: 'disabled',
    path: testInfo.outputPath('narrow-light.png'),
  })

  await page.setViewportSize({ width: 450, height: 720 })
  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await page.getByRole('heading', { name: ledger.name }).dblclick()
  const selectedConnection = page.getByRole('tab', { name: ledger.name })
  await expect(selectedConnection).toHaveAttribute('aria-selected', 'true')
  // Only the first tab extends across the leading clearance.
  await expect(leadingCap).toHaveCSS('opacity', '0')
  await expect(selectedConnection.locator('..')).toHaveCSS('border-left-width', /^(?:0\.5|1)px$/)
  await expect(selectedConnection.locator('..')).toHaveCSS('border-top-left-radius', '8px')
  await expect(selectedConnection).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: `Close ${ledger.name}` })).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: 'AI Assistant' })).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: 'Tasks', exact: true })).toBeInViewport({ ratio: 1 })

  tauri.handle('plugin:window|is_fullscreen', () => true)
  await page.reload()
  await expect(navRail).toHaveCSS('width', '52px')
  await expect(selectedConnection).toBeInViewport({ ratio: 1 })
  const workspaceStrip = page.locator('.workspace-strip')
  await expect.poll(async () => (await workspaceStrip.boundingBox())?.x).toBe(60)
})

test('scrolls overflowing connection tabs without covering top utility buttons', async ({ page, tauri }, testInfo) => {
  const connections = [
    warehouse,
    ...Array.from({ length: 7 }, (_, index) => demoConnection(
      `reporting-${index + 1}`,
      `Regional Reporting Workspace ${index + 1}`,
      'PostgreSQL',
      'accounting',
      5432,
    )),
  ]
  tauri.handle('list_connections', () => connections)
  await page.addInitScript((ids) => {
    localStorage.setItem('tabs', JSON.stringify({
      tabs: [],
      workspaceIds: ids,
      recentWorkspaces: [ids[0]],
    }))
  }, connections.map(connection => connection.id))
  await page.setViewportSize({ width: 560, height: 720 })
  await page.goto('/queries')

  const tabs = page.getByRole('tablist', { name: 'Connection workspaces' })
  const firstTab = tabs.getByRole('tab', { name: warehouse.name })
  const lastTab = tabs.getByRole('tab').last()
  const scrollLeft = page.getByRole('button', { name: 'Scroll connection tabs left' })
  const scrollRight = page.getByRole('button', { name: 'Scroll connection tabs right' })
  const assistant = page.getByRole('button', { name: 'AI Assistant', exact: true })
  const tasks = page.getByRole('button', { name: 'Tasks', exact: true })

  await expect(tabs.getByRole('tab')).toHaveCount(connections.length)
  await expect(scrollLeft).toBeDisabled()
  await expect(scrollRight).toBeEnabled()
  await expect(assistant).toBeInViewport({ ratio: 1 })
  await expect(tasks).toBeInViewport({ ratio: 1 })

  const assistantBounds = (await assistant.boundingBox())!
  const tasksBounds = (await tasks.boundingBox())!
  const scrollRightBounds = (await scrollRight.boundingBox())!
  expect(scrollRightBounds.x + scrollRightBounds.width).toBeLessThanOrEqual(assistantBounds.x)

  const scrollOffset = () => tabs.locator('..').evaluate(view => view.scrollLeft)
  await scrollRight.click()
  await expect.poll(scrollOffset).toBeGreaterThan(0)
  await scrollLeft.click()
  await expect.poll(scrollOffset).toBe(0)
  await firstTab.hover()
  await page.mouse.wheel(0, 240)
  await expect.poll(scrollOffset).toBeGreaterThan(0)
  await expect(firstTab).toHaveAttribute('aria-selected', 'true')

  await firstTab.press('End')
  await expect(lastTab).toBeFocused()
  await expect(lastTab).toBeInViewport({ ratio: 1 })
  await expect(scrollRight).toBeDisabled()
  expect(await assistant.boundingBox()).toEqual(assistantBounds)
  expect(await tasks.boundingBox()).toEqual(tasksBounds)
  await page.screenshot({
    path: testInfo.outputPath('connection-overflow.png'),
  })

  await assistant.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await tasks.click()
  await expect(page.getByText('No transfer tasks')).toBeVisible()

  await page.setViewportSize({ width: 2240, height: 920 })
  await tasks.click()
  await expect(tasks).toHaveAttribute('aria-expanded', 'false')
  await expect(scrollLeft).toHaveCount(0)
  await expect(scrollRight).toHaveCount(0)
  await expect(firstTab).toBeInViewport({ ratio: 1 })
  await expect(lastTab).toBeInViewport({ ratio: 1 })
})

test('preserves table filter, editor state, and loaded data without refetching when switching connection tabs', async ({ page, tauri }) => {
  let warehouseDataFetches = 0
  let warehouseDbFetches = 0
  tauri.handle('list_databases', ({ connectionId }) => {
    if (connectionId === warehouse.id)
      warehouseDbFetches++
    const databases = connectionId === warehouse.id
      ? ['inventory', 'archive']
      : ['accounting']
    return databases.map(name => ({ name, is_system: false }))
  })
  tauri.handle('get_table_data', ({ connectionId }) => {
    if (connectionId === warehouse.id)
      warehouseDataFetches++
    return {
      columns: ['id', 'sku', 'quantity'],
      columnTypes: ['int', 'varchar', 'int'],
      rows: Array.from({ length: 20 }, (_, index) => ({ id: index + 1, sku: `ITEM-${1000 + index}`, quantity: (index * 7) % 53 })),
    }
  })

  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await page.getByRole('button', { name: 'orders', exact: true }).dblclick()
  await expect(page.getByText('ITEM-1000')).toBeVisible()

  const filterInput = page.getByPlaceholder(/^Filter \(SQL WHERE/)
  await filterInput.fill('quantity > 10')
  await page.getByRole('button', { name: 'Apply Filters', exact: true }).click()
  await expect.poll(() => warehouseDataFetches).toBe(2)

  // Open a SQL tab in warehouse and enter text so we can check undo history survives switches.
  await page.locator('.query-tabs').getByRole('button', { name: 'New query', exact: true }).click()
  const editor = page.locator('.sql-editor-container')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('SELECT 42;')
  await expect(editor.locator('.view-line')).toHaveText('SELECT 42;')

  // Switch back to the orders table tab, then open ledger via Connections.
  await page.locator('.query-tabs').getByText('orders', { exact: true }).click()
  await expect(filterInput).toHaveValue('quantity > 10')
  expect(warehouseDataFetches).toBe(2)

  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await page.getByRole('heading', { name: ledger.name }).dblclick()
  await page.getByRole('button', { name: 'payments', exact: true }).dblclick()
  await expect(page.getByText('ITEM-1000')).toBeVisible()

  // Switch back to warehouse connection tab — no refetches, no tab geometry shift, and filter state is intact.
  const warehouseBtn = page.getByRole('tab', { name: warehouse.name })
  const ledgerBtn = page.getByRole('tab', { name: ledger.name })
  const [warehouseBefore, ledgerBefore] = await Promise.all([
    warehouseBtn.boundingBox(),
    ledgerBtn.boundingBox(),
  ])
  const fetchesBeforeSwitch = warehouseDataFetches
  const dbFetchesBeforeSwitch = warehouseDbFetches
  await warehouseBtn.click()
  const [warehouseAfter, ledgerAfter] = await Promise.all([
    warehouseBtn.boundingBox(),
    ledgerBtn.boundingBox(),
  ])
  expect(warehouseAfter!.x).toBeCloseTo(warehouseBefore!.x, 0)
  expect(warehouseAfter!.y).toBeCloseTo(warehouseBefore!.y, 0)
  expect(warehouseAfter!.width).toBeCloseTo(warehouseBefore!.width, 0)
  expect(ledgerAfter!.x).toBeCloseTo(ledgerBefore!.x, 0)
  expect(ledgerAfter!.y).toBeCloseTo(ledgerBefore!.y, 0)
  expect(ledgerAfter!.width).toBeCloseTo(ledgerBefore!.width, 0)
  await expect(filterInput).toHaveValue('quantity > 10')
  await expect(page.getByText('ITEM-1000')).toBeVisible()
  expect(warehouseDataFetches).toBe(fetchesBeforeSwitch)
  expect(warehouseDbFetches).toBe(dbFetchesBeforeSwitch)

  // Switch back to the SQL tab in warehouse, hop to ledger and back, and verify Monaco undo still works.
  await page.locator('.query-tabs').getByText('Query 2', { exact: true }).click()
  await expect(editor.locator('.view-line')).toHaveText('SELECT 42;')
  await page.getByRole('tab', { name: ledger.name }).click()
  await page.getByRole('tab', { name: warehouse.name }).click()
  await expect(editor.locator('.view-line')).toHaveText('SELECT 42;')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+Z')
  await expect(editor.locator('.view-line')).not.toHaveText('SELECT 42;')
})

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test('keeps a cancelled connection from taking over the next connection attempt', async ({ page, tauri }) => {
  const first = deferred()
  const second = deferred()
  const attempts: string[] = []
  tauri.handle('connect_server', async ({ config }) => {
    const { id, database } = config as ServerConfig
    attempts.push(String(id))
    await (id === warehouse.id
      ? first.promise
      : second.promise)
    return { is_connected: true, current_database: database }
  })

  await page.clock.install()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/connections')
  const connect = (name: string) => page.getByRole('button', { name: `Connect · ${name}`, exact: true })
  await page.getByRole('button', { name: `Actions for ${warehouse.name}`, exact: true }).press('Space')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  expect(attempts).toEqual([])
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await connect(warehouse.name).press('Enter')
  await expect.poll(() => attempts).toEqual([warehouse.id])
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveCSS('animation-name', 'none')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()

  await connect(ledger.name).click()
  await expect.poll(() => attempts).toEqual([warehouse.id, ledger.id])
  try {
    first.resolve()
    await expect(page.locator(`button[aria-label="Open in Editor · ${warehouse.name}"]`)).toBeAttached()
    await page.clock.fastForward(1600)
    await expect(dialog).toContainText(ledger.name)
    await expect(page).toHaveURL(/\/connections$/)
  }
  finally {
    first.resolve()
    second.resolve()
  }
  await expect(page.getByRole('tab', { name: ledger.name })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: warehouse.name })).toHaveCount(0)
})

test('restores an Explain-only tab and its height after switching queries', async ({ page, tauri }) => {
  tauri.handle('analyze_sql_editability_command', () => ({ editable: false }))
  tauri.handle('explain_query', () => ({
    database_type: 'postgresql',
    format: 'text',
    raw: 'Result (cost=0.00..0.01 rows=1 width=4)',
    analyze: true,
  }))
  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  const tabs = page.locator('.query-tabs')
  const add = tabs.getByRole('button', { name: 'New query', exact: true })
  await add.click()
  const editor = page.locator('.sql-editor-container')
  await editor.click()
  await page.keyboard.insertText('SELECT 1;')
  await page.locator('.query-editor-toolbar').getByRole('button', { name: /Explain/ }).click()
  const results = page.locator('.query-result-panel')
  const explain = results.getByRole('button', { name: 'Explain', exact: true })
  await expect(explain).toHaveAttribute('aria-pressed', 'true')
  const resize = results.getByRole('separator', { name: 'Resize query results' })
  await resize.press('ArrowUp')
  await expect(resize).toHaveAttribute('aria-valuenow', '316')
  await add.click()
  await expect(results).toHaveCount(0)
  await tabs.getByText('Query 1', { exact: true }).click()
  await expect(explain).toHaveAttribute('aria-pressed', 'true')
  await expect(resize).toHaveAttribute('aria-valuenow', '316')
})

test('prevents a second Execute while a query is pending and makes resizing accessible', async ({ page, tauri }) => {
  const pending = deferred()
  const calls: Record<string, unknown>[] = []
  tauri.handle('execute_query', async (args) => {
    calls.push(args)
    await pending.promise
    return {
      status: 'success',
      data: {
        columns: ['id'],
        columnTypes: ['int'],
        rows: [
          { id: 1 },
        ],
      },
    }
  })
  tauri.handle('analyze_sql_editability_command', () => ({ editable: false }))

  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await page.locator('.query-tabs').getByRole('button', { name: 'New query', exact: true }).click()
  const editor = page.locator('.sql-editor-container')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('SELECT 1;')
  const execute = page.getByRole('button', { name: 'Execute', exact: true })
  await execute.click()
  try {
    await expect.poll(() => calls.length).toBe(1)
    await expect(execute).toBeDisabled()
    await editor.click()
    await page.keyboard.press('ControlOrMeta+Enter')
  }
  finally {
    pending.resolve()
  }
  const results = page.locator('.query-result-panel')
  await expect(results.getByText('1', { exact: true }).first()).toBeVisible()
  await expect(execute).toBeEnabled()
  expect(calls).toEqual([
    { connectionId: warehouse.id, database: 'inventory', sql: 'SELECT 1;' },
  ])

  const sidebar = page.getByRole('separator', { name: 'Resize database sidebar' })
  await expect(sidebar).toHaveAttribute('aria-valuenow', '250')
  await sidebar.press('ArrowRight')
  await expect(sidebar).toHaveAttribute('aria-valuenow', '266')
  await sidebar.click()
  const options = page.getByRole('dialog', { name: 'Resize database sidebar' })
  await options.getByRole('button', { name: 'Increase' }).click()
  await expect(sidebar).toHaveAttribute('aria-valuenow', '282')
  await page.keyboard.press('Escape')
  await expect(sidebar).toBeFocused()

  const bounds = (await sidebar.boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width / 2 + 32, bounds.y + bounds.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect(sidebar).toHaveAttribute('aria-valuenow', '314')
  await expect(options).toHaveCount(0)

  const resultHandle = results.getByRole('separator', { name: 'Resize query results' })
  await expect(resultHandle).toHaveCSS('cursor', 'row-resize')
  await resultHandle.press('ArrowUp')
  await expect(resultHandle).toHaveAttribute('aria-valuenow', '316')
  const column = results.getByRole('separator', { name: 'Resize column id' })
  await column.press('ArrowRight')
  await expect(column).toHaveAttribute('aria-valuenow', '166')
})

test('runs the confirmed table action on the displayed target and keeps failures retryable', async ({ page, tauri }) => {
  const pending = deferred()
  const calls: Record<string, unknown>[] = []
  tauri.handle('execute_query', async (args) => {
    calls.push(args)
    if (calls.length === 1) {
      await pending.promise
      return {
        status: 'error',
        error: { code: 'TEST', message: 'Synthetic failure' },
      }
    }
    return {
      status: 'success',
      data: { rows: [], columns: [] },
    }
  })

  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  const table = page.getByRole('button', { name: 'orders', exact: true })
  const trigger = page.getByRole('button', { name: 'Actions for orders' })
  await table.press('Shift+F10')
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('menuitem', { name: 'Drop Table' })).toBeFocused()
  await page.keyboard.press('Enter')

  const dialog = page.getByRole('alertdialog', { name: 'Drop Table' })
  await expect(dialog).toContainText('Local Warehouse / inventory / orders')
  const drop = dialog.getByRole('button', { name: 'Drop', exact: true })
  await drop.click()
  try {
    await expect.poll(() => calls.length).toBe(1)
    await expect(drop).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
  }
  finally {
    pending.resolve()
  }
  await expect(dialog.getByRole('alert')).toContainText('Synthetic failure')
  await drop.click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await trigger.press('Space')
  await page.getByRole('menuitem', { name: 'Truncate', exact: true }).click()
  const truncate = page.getByRole('alertdialog', { name: 'Truncate Table' })
  await truncate.getByRole('button', { name: 'Truncate', exact: true }).click()
  await expect(truncate).toHaveCount(0)
  expect(calls).toEqual([
    { connectionId: warehouse.id, database: 'inventory', sql: 'DROP TABLE IF EXISTS `orders`;' },
    { connectionId: warehouse.id, database: 'inventory', sql: 'DROP TABLE IF EXISTS `orders`;' },
    { connectionId: warehouse.id, database: 'inventory', sql: 'TRUNCATE TABLE `orders`;' },
  ])
})

test('retries only the rows that failed in a partial batch deletion', async ({ page, tauri }) => {
  const writes: unknown[] = []
  tauri.handle('delete_table_row', ({ pkValues, connectionId, database }) => {
    expect(connectionId).toBe(warehouse.id)
    expect(database).toBe('inventory')
    writes.push(pkValues)
    if (writes.length === 2)
      throw new Error('Synthetic row denied')
  })

  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await page.getByRole('button', { name: 'orders', exact: true }).dblclick()
  await expect(page.getByText('ITEM-1000', { exact: true })).toBeVisible()
  const boxes = page.locator('tbody input[type="checkbox"]')
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  await page.getByRole('button', { name: 'Delete Selected (2)' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Local Warehouse / inventory / orders')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('1 deleted. 1 failed.')
  await expect(dialog.getByRole('alert')).toContainText('id: 2 · Synthetic row denied')
  await expect(dialog.getByRole('alert')).not.toContainText('id: 1')
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(writes).toEqual([
    { id: 1 },
    { id: 2 },
    { id: 2 },
  ])
})

test('keeps resize options reachable in a compact Chinese workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('lang', 'zhCN'))

  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  await expect(page.locator('html')).toHaveAttribute('theme', 'dark')
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1.25'
  })
  const sidebar = page.getByRole('separator', { name: '调整数据库侧栏大小' })
  await expect(sidebar).toBeInViewport()
  await sidebar.click()
  const options = page.getByRole('dialog', { name: '调整数据库侧栏大小' })
  const increase = options.getByRole('button', { name: '放大' })
  await expect(increase).toBeInViewport({ ratio: 1 })
  await increase.click()
  await expect(sidebar).toHaveAttribute('aria-valuenow', '266')
  await page.keyboard.press('Escape')
  await expect(sidebar).toBeFocused()
})

test('places history clear icon buttons in the search row with hover tooltips', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => {
    localStorage.setItem('history', JSON.stringify({
      maxEntries: 500,
      entries: [
        {
          id: 'fav-1',
          sql: 'SELECT * FROM orders LIMIT 10;',
          connectionId: 'warehouse',
          connectionName: 'Local Warehouse',
          database: 'inventory',
          timestamp: Date.now() - 60_000,
          executionTime: 18,
          status: 'success',
          isFavorite: true,
        },
        {
          id: 'plain-1',
          sql: 'SELECT count(*) FROM payments;',
          connectionId: 'ledger',
          connectionName: 'Staging Ledger',
          database: 'accounting',
          timestamp: Date.now() - 120_000,
          executionTime: 42,
          status: 'error',
          isFavorite: false,
        },
      ],
    }))
  })
  await page.goto('/history')

  const banner = page.getByRole('banner')
  const search = page.getByPlaceholder('Search queries...')
  const clearNonFavorites = page.getByRole('button', { name: 'Clear Non-Favorites', exact: true })
  const clearAll = page.getByRole('button', { name: 'Clear All', exact: true })

  await expect(banner.getByRole('button', { name: 'Clear Non-Favorites', exact: true })).toHaveCount(0)
  await expect(banner.getByRole('button', { name: 'Clear All', exact: true })).toHaveCount(0)
  await expect(clearNonFavorites).toHaveText('')
  await expect(clearAll).toHaveText('')
  await expect(clearNonFavorites).toBeEnabled()
  await expect(clearAll).toBeEnabled()

  const [searchBox, nonFavBox, clearAllBox] = await Promise.all([
    search.boundingBox(),
    clearNonFavorites.boundingBox(),
    clearAll.boundingBox(),
  ])
  expect(Math.abs(nonFavBox!.y - searchBox!.y)).toBeLessThan(1)
  expect(Math.abs(clearAllBox!.y - searchBox!.y)).toBeLessThan(1)
  expect(nonFavBox!.height).toBe(searchBox!.height)
  expect(clearAllBox!.height).toBe(searchBox!.height)

  await clearNonFavorites.hover()
  await expect(page.getByRole('tooltip', { name: 'Clear Non-Favorites' })).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('history-toolbar-dark.png'),
    animations: 'disabled',
  })

  await clearAll.hover()
  await expect(page.getByRole('tooltip', { name: 'Clear All' })).toBeVisible()

  await clearNonFavorites.click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Clear Non-Favorites', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(clearNonFavorites).toBeDisabled()
  await expect(clearNonFavorites).toHaveAttribute('aria-disabled', 'true')

  // Disabled button still displays tooltip on hover and ignores click.
  await clearNonFavorites.hover()
  await expect(page.getByRole('tooltip', { name: 'Clear Non-Favorites' })).toBeVisible()
  await clearNonFavorites.click({ force: true })
  await expect(dialog).toHaveCount(0)
})

test('keeps the database tree and its content on one flush hairline', async ({ page }, testInfo) => {
  await page.goto('/connections')
  await page.getByRole('heading', { name: warehouse.name }).dblclick()
  const sidebar = page.locator('#query-workspace > div > div').first()
  const content = page.locator('#query-workspace > div > div').last()
  const handle = page.getByRole('separator', { name: 'Resize database sidebar' })
  const expectFlushSeam = async () => {
    const [sidebarBounds, handleBounds, contentBounds] = await Promise.all([
      sidebar.boundingBox(),
      handle.boundingBox(),
      content.boundingBox(),
    ])
    const seamX = sidebarBounds!.x + sidebarBounds!.width
    expect(contentBounds!.x).toBe(seamX)
    expect(Math.abs(handleBounds!.x + handleBounds!.width / 2 - seamX)).toBeLessThanOrEqual(1)
    await expect(sidebar).toHaveCSS('border-right-style', 'solid')
    await expect(sidebar).toHaveCSS('border-right-width', /^(?:0\.5|1)px$/)
    await expect(content).toHaveCSS('border-left-width', '0px')
    return seamX
  }
  await expect(handle).toBeVisible()
  await expect(handle).toHaveCSS('cursor', 'col-resize')
  const seamX = await expectFlushSeam()
  await page.screenshot({
    path: testInfo.outputPath('tree-seam.png'),
    clip: {
      x: seamX - 60,
      y: 40,
      width: 120,
      height: 360,
    },
  })

  await handle.focus()
  await handle.press('ArrowRight')
  await expect(handle).toHaveAttribute('aria-valuenow', '266')
  await expectFlushSeam()
})

test('routes shortcuts to the focused editor after switching connections', async ({ page, tauri }) => {
  const calls: Record<string, unknown>[] = []
  tauri.handle('execute_query', (args) => {
    calls.push(args)
    return {
      status: 'success',
      data: {
        columns: ['marker'],
        rows: [
          { marker: 'done' },
        ],
      },
    }
  })
  tauri.handle('analyze_sql_editability_command', () => ({ editable: false }))
  const editor = page.locator('.sql-editor-container:visible')
  const open = async (connection: ServerConfig, sql: string) => {
    await page.getByRole('heading', { name: connection.name }).dblclick()
    await page.getByRole('button', { name: 'New Query', exact: true }).click()
    await editor.click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText(sql)
  }

  await page.goto('/connections')
  await open(warehouse, 'SELECT 11 AS marker')
  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await open(ledger, 'SELECT 22 AS marker')
  await page.getByRole('tab', { name: warehouse.name }).click()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect.poll(() => calls).toEqual([
    { connectionId: warehouse.id, database: 'inventory', sql: 'SELECT 11 AS marker' },
  ])
  await page.keyboard.press('ControlOrMeta+Slash')
  await expect(editor.locator('.view-line')).toHaveText('-- SELECT 11 AS marker')
  await page.getByRole('tab', { name: ledger.name }).click()
  await expect(editor.locator('.view-line')).toHaveText('SELECT 22 AS marker')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect.poll(() => calls.at(-1)).toEqual({
    connectionId: ledger.id,
    database: 'accounting',
    sql: 'SELECT 22 AS marker',
  })
})
