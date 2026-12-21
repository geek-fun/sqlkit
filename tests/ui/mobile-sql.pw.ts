import { expect, test } from './fixtures/app'

test.use({
  hasTouch: true,
  viewport: { width: 390, height: 844 },
})

test.beforeEach(async ({ page, tauri }) => {
  tauri.handle('mobile_cancel', () => null)
  await page.addInitScript(() => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_OS_PLUGIN_INTERNALS__: { platform: 'ios' },
    })
  })
})

test('touch navigation isolates queries and preserves exact positional cells across resizing', async ({
  page,
  tauri,
}) => {
  const queries: string[] = []
  const columns = ['n', 'n', 'missing', 'blank'].map(name => ({ name, kind: 'text' }))
  const rows = Array.from({ length: 104 }, () => [
    '9007199254740993',
    '1.234567890123456789',
    null,
    '',
  ])
  tauri.handle('mobile_read', ({ action, config }) => {
    const request = action as { kind: string, sql: string }
    if (request.kind === 'databases') {
      return {
        columns,
        rows: [
          ['one'],
          ['two'],
        ],
      }
    }
    if (request.kind === 'query')
      queries.push((config as { database: string }).database)
    return { columns, rows, truncated: false }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Create Connection', exact: true }).tap()
  await page.getByRole('button', { name: 'PostgreSQL' }).tap()
  const form = page.locator('form')
  await form.getByLabel('Host').fill('db.example.test')
  await form.getByLabel('Database', { exact: true }).fill('one')
  await form.getByLabel('Username').fill('reader')
  await form.locator('#secret').fill('private-value')
  await form.getByRole('button', { name: 'Save and connect' }).tap()
  await page.getByRole('button', { name: 'SQL tools' }).tap()
  await page.getByRole('button', { name: 'SELECT 1', exact: true }).tap()
  await expect(page.locator('.cm-content')).toHaveText('SELECT 1')
  expect(queries).toEqual([])
  await page.getByRole('button', { name: 'Add to favorites' }).tap()
  await page.getByRole('button', { name: 'Run' }).tap()
  await page.getByRole('button', { name: 'Next' }).tap()
  await page.locator('.result').first().tap()
  await expect(page.locator('.field pre')).toHaveText([
    ...(rows[0].slice(0, 2) as string[]),
    'NULL',
    'Empty string',
  ])
  await page.setViewportSize({ width: 1100, height: 780 })
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Row 101')
  await page.getByRole('button', { name: 'Close', exact: true }).tap()
  await page.locator('th button').nth(1).tap()
  await expect(page.locator('td').first()).toHaveText('1.234567890123456789')
  await page.locator('td button').first().tap()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Row 101')
  await page.keyboard.press('Escape')
  await expect(page.locator('.pager')).toContainText('101')
  await page.getByRole('button', { name: 'Edit', exact: true }).tap()
  await expect(page.locator('.cm-content')).toHaveText('SELECT 1')
  await page.getByRole('button', { name: 'Results', exact: true }).tap()
  await page.locator('nav [aria-label="Connections"]').tap()
  await page.locator('.profile button').first().tap()
  await expect(page.locator('.pager')).toContainText('101')
  await page.setViewportSize({ width: 1100, height: 780 })
  await page.locator('.database').tap()
  await page.getByRole('button', { name: 'two' }).tap()
  await expect(page.locator('.pager')).toContainText('101')
  await expect(page.locator('.cm-content')).toHaveText('SELECT 1')
  await page.getByRole('button', { name: 'Run one', exact: true }).tap()
  await expect(page.locator('.grid-scroll')).toBeVisible()
  await page.getByRole('button', { name: 'New query' }).tap()
  await expect(page.getByRole('tab', { name: 'SQL 2 · two' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cm-placeholder')).toBeVisible()
  await expect(page.locator('.grid-scroll')).toHaveCount(0)
  await page.locator('nav [aria-label="History"]').tap()
  await page.getByRole('button', { name: 'Favorites', exact: true }).tap()
  await page.locator('main .option').tap()
  await expect(page.locator('.cm-content')).toHaveText('SELECT 1')
  await expect(page.locator('.database')).toHaveText('two')
  await expect(page.getByRole('tab', { name: 'SQL 1 · one' })).toHaveAttribute('aria-selected', 'true')
  expect(queries).toEqual(['one', 'one'])
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(
    /private-value|reader|SELECT/,
  )
})

test('cancel wins over late replies, back preserves the session and disconnect requires confirmation', async ({
  page,
  tauri,
}) => {
  const cancelled: string[] = []
  let finish: (result: unknown) => void = () => {}
  tauri.handle('mobile_read', ({ action }) =>
    (action as { kind: string }).kind === 'query'
      ? new Promise((resolve) => {
          finish = resolve
        })
      : { columns: [], rows: [] })
  tauri.handle('mobile_cancel', ({ id }) => {
    cancelled.push(String(id))
    return null
  })
  await page.addInitScript(() => {
    localStorage.setItem(
      'mobile.profiles',
      JSON.stringify([
        {
          id: 'p',
          name: 'Demo',
          host: 'db.test',
          port: 3306,
          engine: 'mysql',
          environment: 'dev',
          database: 'demo',
          pinned: false,
          timeout: 15,
        },
      ]),
    )
  })
  await page.goto('/')
  await page.locator('.profile button').first().tap()
  await page.getByLabel('Username').fill('reader')
  await page.getByRole('button', { name: 'Save and connect' }).tap()
  await page.locator('.cm-content').fill('SELECT 123')
  await page.getByRole('button', { name: 'Run' }).tap()
  await page.getByRole('button', { name: 'Cancel' }).tap()
  await expect.poll(() => cancelled.length).toBe(1)
  finish({
    columns: [
      { name: 'x', kind: 'text' },
    ],
    rows: [
      ['late'],
    ],
  })
  await expect(page.getByRole('alert')).toContainText('Stopped')
  await page.keyboard.press('Escape')
  await page.locator('.profile button').first().tap()
  await expect(page.locator('.cm-content')).toHaveText('SELECT 123')
  await expect(page.locator('.results')).toHaveCount(0)
  await page.locator('.app-rail').getByRole('button', { name: 'Connections' }).tap()
  await page.locator('.profile button').last().tap()
  await page.getByRole('button', { name: 'Disconnect' }).tap()
  await page.getByRole('button', { name: 'Confirm' }).tap()
  await page.locator('.profile button').first().tap()
  await expect(page.getByLabel('Username')).toHaveValue('')
})

async function connect(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Create Connection', exact: true }).tap()
  await page.getByRole('button', { name: 'PostgreSQL' }).tap()
  await page.getByLabel('Host').fill('db.example.test')
  await page.getByLabel('Database', { exact: true }).fill('orders')
  await page.getByLabel('Username').fill('reader')
  await page.getByRole('button', { name: 'Save and connect' }).tap()
  await expect(page.locator('.cm-content')).toBeVisible()
}

test('tabs own editor selection, undo, formatting and results even when replies finish out of order', async ({ page, tauri }) => {
  const queries: string[] = []
  let finish: () => void = () => {}
  const reply = (value: string) => ({
    columns: [
      { name: 'value', kind: 'text' },
    ],
    rows: [
      [value],
    ],
    truncated: false,
  })
  tauri.handle('mobile_read', ({ action }) => {
    const { sql, kind } = action as { sql: string, kind: string }
    if (kind !== 'query')
      return reply('')
    queries.push(sql)
    if (sql === 'SELECT 111')
      return new Promise((resolve) => { finish = () => resolve(reply('first response')) })
    return reply('second response')
  })
  await page.setViewportSize({ width: 1180, height: 820 })
  await connect(page)
  const content = page.locator('.cm-content')
  const first = page.getByRole('tab', { name: 'SQL 1 · orders' })
  const second = page.getByRole('tab', { name: 'SQL 2 · orders' })
  await content.fill('SELECT 111')
  await page.getByRole('button', { name: 'Run', exact: true }).tap()
  await expect.poll(() => queries.length).toBe(1)
  await page.getByRole('button', { name: 'New query' }).tap()
  await expect(second).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cm-placeholder')).toBeVisible()
  await content.fill('select 222 from orders')
  await page.getByRole('button', { name: 'Format SQL' }).tap()
  await expect(page.locator('.cm-line').first()).toContainText('SELECT')
  await page.getByRole('button', { name: 'Undo', exact: true }).tap()
  await expect(content).toHaveText('select 222 from orders')
  await content.press('Home')
  for (let i = 0; i < 10; i++)
    await page.keyboard.press('Shift+ArrowRight')
  await expect(page.getByRole('button', { name: 'Run selection' })).toBeVisible()
  await page.getByRole('button', { name: 'Run selection' }).tap()
  await expect(page.locator('.results')).toContainText('second response')
  await expect(page.locator('.executed')).toHaveText('select 222')
  finish()
  await first.tap()
  await expect(content).toHaveText('SELECT 111')
  await expect(page.locator('.results')).toContainText('first response')
  await second.tap()
  await expect(page.locator('.results')).toContainText('second response')
  await expect(page.getByRole('button', { name: 'Run selection' })).toBeVisible()
  await page.getByRole('button', { name: 'Redo', exact: true }).tap()
  await expect(page.locator('.cm-line').first()).toContainText('SELECT')
  await page.getByRole('button', { name: 'Close SQL 2' }).tap()
  await page.getByRole('button', { name: 'Cancel', exact: true }).tap()
  await expect(second).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: 'Close SQL 2' }).tap()
  await page.getByRole('button', { name: 'Discard' }).tap()
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await expect(second).toHaveCount(0)
  expect(queries).toEqual(['SELECT 111', 'select 222'])
})

test('SQL tools preserve a draft on phones and a closed running tab ignores late data', async ({ page, tauri }) => {
  const cancelled: string[] = []
  let resolveQuery: (data: unknown) => void = () => {}
  tauri.handle('mobile_cancel', ({ id }) => cancelled.push(String(id)))
  tauri.handle('mobile_read', ({ action }) => (action as { kind: string }).kind === 'query'
    ? new Promise((resolve) => { resolveQuery = resolve })
    : { columns: [], rows: [] })
  await connect(page)
  const sql = page.getByRole('textbox', { name: 'SQL', exact: true })
  await sql.fill('SELECT untouched')
  await page.getByRole('button', { name: 'SQL tools' }).tap()
  await page.getByRole('button', { name: 'SELECT 1', exact: true }).tap()
  await expect(page.locator('.query-tabs').getByRole('tab')).toHaveCount(2)
  await expect(sql).toHaveText('SELECT 1')
  await page.getByRole('button', { name: 'Run', exact: true }).tap()
  await expect(page.locator('.commands')).toContainText('Cancel')
  await page.getByRole('button', { name: 'Close SQL 2' }).tap()
  await page.getByRole('button', { name: 'Discard' }).tap()
  await expect.poll(() => cancelled.length).toBe(1)
  resolveQuery({
    columns: [
      { name: 'n', kind: 'text' },
    ],
    rows: [
      ['late'],
    ],
  })
  await expect(sql).toHaveText('SELECT untouched')
  await expect(page.locator('.results')).toHaveCount(0)
  await page.setViewportSize({ width: 740, height: 210 })
  await page.getByRole('button', { name: 'Query tabs' }).tap()
  await page.getByRole('button', { name: 'New query' }).tap()
  await expect(page.locator('.cm-placeholder')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 630 })
  await page.getByRole('tab', { name: 'SQL 1' }).tap()
  await expect(sql).toHaveText('SELECT untouched')
  await page.getByRole('button', { name: 'Search', exact: true }).tap()
  await page.getByRole('searchbox').fill('untouched')
  await page.getByRole('button', { name: 'Next', exact: true }).tap()
  await expect(page.getByRole('button', { name: 'Run selection' })).toBeEnabled()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('untouched')
})

test('connection workspaces keep open order, the active child, browser and running queries across switches', async ({ page, tauri }) => {
  const probes: string[] = []
  let finish = () => {}
  tauri.handle('mobile_read', ({ action, config }) => {
    const { kind } = action as { kind: string }
    const { database } = config as { database: string }
    if (kind === 'probe')
      probes.push(database)
    if (kind === 'query') {
      return new Promise((resolve) => {
        finish = () => resolve({
          columns: [
            { name: 'source', kind: 'text' },
          ],
          rows: [
            [database],
          ],
        })
      })
    }
    return {
      columns: [],
      rows: [
        ['public'],
      ],
    }
  })
  await page.addInitScript(() => {
    localStorage.setItem('mobile.profiles', JSON.stringify(['Billing', 'Archive', 'Inventory'].map(name => ({
      id: name,
      name,
      database: name.toLowerCase(),
      host: 'db.test',
      port: 5432,
      engine: 'postgresql',
      environment: 'dev',
      pinned: false,
      timeout: 15,
    }))))
  })
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto('/')
  const bar = page.getByRole('tablist', { name: 'Connection workspaces' })
  const connection = (name: string) => bar.getByRole('tab', { name })
  const select = async (name: string) => {
    await page.getByRole('button', { name: 'Select a connection' }).tap()
    await page.locator('dialog .option').filter({ hasText: name }).tap()
  }
  const authenticate = async () => {
    await page.getByLabel('Username').fill('reader')
    await page.getByRole('button', { name: 'Save and connect' }).tap()
    await expect(page.locator('.cm-content')).toBeVisible()
  }
  await page.locator('.profile button').first().tap()
  await authenticate()
  await page.locator('.cm-content').fill('SELECT 1')
  await page.getByRole('button', { name: 'New query' }).tap()
  await page.locator('.cm-content').fill('SELECT 2')
  await page.locator('aside input').fill('pub')
  await page.getByRole('button', { name: 'Run', exact: true }).tap()
  await select('Archive')
  await authenticate()
  await expect(page.locator('aside input')).toHaveValue('')
  await page.getByRole('button', { name: 'Objects' }).tap()
  await expect(page.locator('aside.catalog')).toHaveCount(0)
  await expect(page.locator('.cm-placeholder')).toBeVisible()
  await bar.getByRole('button', { name: 'Close Billing' }).tap()
  await expect(page.getByRole('dialog')).toContainText('Wait for the queries')
  await page.keyboard.press('Escape')
  finish()
  await select('Inventory')
  await authenticate()
  await select('Billing')
  await expect(bar.getByRole('tab')).toHaveCount(3)
  await expect(bar.locator('strong')).toHaveText(['Billing', 'Archive', 'Inventory'])
  await expect(page.getByRole('tab', { name: 'SQL 2 · billing' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('aside input')).toHaveValue('pub')
  await expect(page.locator('.cm-content')).toHaveText('SELECT 2')
  await expect(page.locator('.results')).toContainText('billing')
  await connection('Billing').press('ArrowRight')
  await expect(connection('Archive')).toHaveAttribute('aria-selected', 'true')
  await connection('Inventory').tap()
  await connection('Billing').click()
  await bar.getByRole('button', { name: 'Close Billing' }).tap()
  await page.getByRole('button', { name: 'Cancel', exact: true }).tap()
  await expect(connection('Billing')).toHaveAttribute('aria-selected', 'true')
  await connection('Billing').press('Delete')
  await page.getByRole('button', { name: /session favorites and close/ }).tap()
  await expect(connection('Inventory')).toHaveAttribute('aria-selected', 'true')
  await expect(connection('Billing')).toHaveCount(0)
  await page.getByRole('button', { name: 'Close SQL 1' }).tap()
  await expect(page.getByText('No query tab open')).toBeVisible()
  await expect(page.locator('aside.catalog')).toBeVisible()
  await expect(page.locator('.database')).toHaveText('inventory')
  await connection('Archive').tap()
  await expect(page.locator('aside.catalog')).toHaveCount(0)
  await connection('Inventory').tap()
  await page.getByRole('button', { name: /New query/ }).tap()
  await expect(page.locator('.cm-placeholder')).toBeVisible()
  await page.locator('nav [aria-label="History"]').tap()
  await page.getByRole('button', { name: 'Favorites', exact: true }).tap()
  await expect(page.locator('main .option')).toHaveCount(2)
  await page.locator('main .option').filter({ hasText: 'SELECT 2' }).tap()
  await expect(connection('Billing')).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cm-content')).toHaveText('SELECT 2')
  expect(probes).toEqual(['billing', 'archive', 'inventory'])
})

test('primary pages use the rail and expose each creation or navigation action once', async ({ page, tauri }) => {
  tauri.handle('mobile_read', () => ({ columns: [], rows: [] }))
  const rail = page.locator('.app-rail')
  const create = page.getByRole('button', { name: 'Create Connection', exact: true })
  const github = page.getByRole('button', { name: 'GitHub', exact: true })
  const go = async (name: string) => {
    const button = rail.getByRole('button', { name, exact: true })
    await button.tap()
    await expect(button).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('main header .lucide-chevron-left')).toHaveCount(0)
  }
  await page.goto('/')
  await expect(create).toHaveCount(1)
  await go('Queries')
  await create.tap()
  await expect(page.getByRole('button', { name: 'MySQL', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).tap()
  await go('Data Studio')
  await expect(page.getByRole('button', { name: 'Queries', exact: true })).toHaveCount(1)
  await go('History')
  await go('Settings')
  await page.getByRole('tab', { name: 'About', exact: true }).tap()
  await expect(github).toHaveCount(1)
  await expect(page.locator('main')).toContainText('GitHub')
  await page.setViewportSize({ width: 1180, height: 820 })
  await expect(rail.getByRole('button', { name: 'GitHub' })).toBeVisible()
  await expect(github).toHaveCount(1)
  await go('Connections')
  await create.tap()
  await page.getByRole('button', { name: 'MySQL', exact: true }).tap()
  await page.getByLabel('Host').fill('db.example.test')
  await page.getByLabel('Database', { exact: true }).fill('orders')
  await page.getByLabel('Username').fill('reader')
  await page.getByRole('button', { name: 'Save and connect' }).tap()
  const header = page.locator('.connection-tabs')
  await expect(header.locator('.workspace-rail:first-child')).toBeVisible()
  await expect(header.locator(':scope > button')).toHaveCount(1)
  await expect(header.getByRole('button', { name: 'Select a connection' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Objects', exact: true })).toBeVisible()
  const picker = page.getByRole('button', { name: 'Query tabs', exact: true })
  await expect(picker).toHaveCount(0)
  await page.getByRole('button', { name: 'New query', exact: true }).tap()
  await expect(picker).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(header.locator('.workspace-rail:first-child')).toBeVisible()
  await go('Connections')
  await expect(create).toHaveCount(1)
  await expect(page.locator('.main-heading button')).toBeVisible()
  await go('Queries')
  await expect(page.locator('.query-tabs [role=tab]')).toHaveCount(2)
})

test('phone and tablet share destinations, preferences and the active SQL workspace', async ({ page, tauri }) => {
  tauri.handle('mobile_read', () => ({ columns: [], rows: [] }))
  await connect(page)
  await page.locator('.cm-content').fill('SELECT 81')
  const rail = page.locator('.app-rail')
  await expect(rail).toHaveCSS('flex-direction', 'row')
  await expect(rail.getByRole('button', { name: 'Queries' })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-tauri-drag-region]')).toHaveCount(0)
  await rail.getByRole('button', { name: 'Settings' }).tap()
  await page.getByRole('tab', { name: 'Editor' }).tap()
  await page.getByRole('spinbutton', { name: 'Font Size' }).fill('18')
  await page.getByRole('switch', { name: 'Show Line Numbers' }).tap()
  await page.setViewportSize({ width: 820, height: 1180 })
  await expect(rail).toHaveCSS('flex-direction', 'column')
  await expect(rail.getByRole('button', { name: 'GitHub' })).toBeVisible()
  await rail.getByRole('button', { name: 'Account & Plan' }).tap()
  await expect(page.getByRole('tabpanel')).toContainText('local sessions')
  await rail.getByRole('button', { name: 'Data Studio' }).tap()
  await expect(page.locator('main')).toContainText('read-only SQL')
  await rail.getByRole('button', { name: 'Queries' }).tap()
  await expect(page.locator('.cm-content')).toHaveText('SELECT 81')
  await expect(page.locator('.cm-editor')).toHaveCSS('font-size', '18px')
  await expect(page.locator('.cm-lineNumbers')).toHaveCount(0)
  await page.setViewportSize({ width: 1180, height: 375 })
  await expect(rail).toHaveCSS('flex-direction', 'column')
  await expect(page.locator('aside.catalog')).toBeVisible()
  await rail.getByRole('button', { name: 'Connections' }).tap()
  await page.getByRole('button', { name: 'List view' }).tap()
  await page.getByRole('searchbox').fill('unrelated')
  await expect(page.locator('.profile')).toHaveCount(0)
  await page.getByRole('searchbox').fill('orders')
  await expect(page.locator('.connection-list.list .profile')).toHaveCount(1)
  await page.locator('.profile button').last().tap()
  await page.getByRole('button', { name: 'Duplicate' }).tap()
  await expect(page.getByLabel('Username')).toHaveValue('')
  await expect(page.locator('#secret')).toHaveValue('')
  await page.reload()
  await expect(page.locator('.profile')).toHaveCount(1)
  await rail.getByRole('button', { name: 'Settings' }).tap()
  await page.getByRole('tab', { name: 'Editor' }).tap()
  await expect(page.getByRole('spinbutton', { name: 'Font Size' })).toHaveValue('18')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('SELECT 81')
})

test('tree expansion and history use the original database without replaying a query', async ({ page, tauri }) => {
  await page.setViewportSize({ width: 1180, height: 820 })
  const executed: string[] = []
  tauri.handle('mobile_read', ({ action }) => {
    const { kind, sql } = action as { kind: string, sql: string }
    if (kind === 'query') {
      executed.push(sql)
      if (sql.includes('bad'))
        throw new Error('failed')
    }
    const rows: Record<string, string[][]> = {
      schemas: [
        ['public'],
      ],
      tables: [
        ['customers'],
      ],
      columns: [
        ['name', 'text'],
      ],
      query: Array.from({ length: 101 }, (_, i) => [
        String(i + 1),
      ]),
    }
    return {
      columns: [
        { name: 'id', kind: 'int' },
      ],
      rows: rows[kind] ?? [],
    }
  })
  await connect(page)
  const catalog = page.locator('aside.catalog')
  await catalog.getByRole('button', { name: 'public' }).tap()
  await catalog.getByRole('button', { name: 'customers', exact: true }).tap()
  await expect(catalog.getByRole('button', { name: /name.*text/ })).toBeVisible()
  await page.locator('.cm-content').fill('SELECT 90')
  await page.getByRole('button', { name: 'Run', exact: true }).tap()
  await page.getByRole('button', { name: /Rows per page/ }).tap()
  await page.getByRole('menuitem', { name: /^50\b/ }).tap()
  await page.getByRole('button', { name: /Next page/i }).tap()
  await expect(page.locator('.results td').first()).toHaveText('51')
  await page.getByRole('button', { name: 'New query' }).tap()
  await page.locator('.cm-content').fill('SELECT bad')
  await page.getByRole('button', { name: 'Run', exact: true }).tap()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.locator('.app-rail [aria-label="History"]').tap()
  const history = page.locator('.mobile-history')
  await expect(history.locator('tbody tr')).toHaveCount(2)
  await history.getByRole('combobox').tap()
  await page.getByRole('option', { name: 'Error', exact: true }).tap()
  await expect(history.locator('tbody tr')).toHaveCount(1)
  await expect(history.locator('tbody')).toContainText('SELECT bad')
  await history.getByRole('combobox').tap()
  await page.getByRole('option', { name: 'All', exact: true }).tap()
  await history.getByRole('textbox').fill('90')
  await history.getByRole('button', { name: 'Re-run in Editor' }).tap()
  await expect(page.getByRole('tab', { name: 'SQL 1 · orders' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.results td').first()).toHaveText('51')
  await expect(catalog.getByRole('button', { name: /name.*text/ })).toBeVisible()
  expect(executed).toEqual(['SELECT 90', 'SELECT bad'])
  await page.locator('.app-rail [aria-label="Connections"]').tap()
  await page.locator('.profile button').last().tap()
  await page.getByRole('button', { name: 'Disconnect' }).tap()
  await page.getByRole('button', { name: 'Confirm' }).tap()
  await page.locator('.app-rail [aria-label="History"]').tap()
  await expect(history.locator('tbody')).not.toContainText('SELECT')
})

test('phone object browser shares the desktop groups, icons and single-line rows', async ({ page, tauri }) => {
  const reads: string[] = []
  tauri.handle('mobile_read', ({ action }) => {
    const { kind, schema, table } = action as { kind: string, schema?: string, table?: string }
    const rows: Record<string, string[][]> = {
      schemas: [
        ['public'],
      ],
      tables: [
        ['orders'],
        ['orders_archive_with_a_very_long_table_name'],
      ],
      views: [
        ['orders_today', 'VIEW'],
        ['daily_totals', 'MATERIALIZED VIEW'],
      ],
      procedures: [
        ['refresh_orders'],
      ],
      functions: [
        ['order_count'],
      ],
      columns: [
        ['id', 'bigint'],
        ['customer_name', 'character varying'],
      ],
    }
    if (kind !== 'probe')
      reads.push([kind, schema, table].filter(Boolean).join('.'))
    return { columns: [], rows: rows[kind] ?? [], truncated: false }
  })
  await connect(page)
  await page.getByRole('button', { name: 'Objects' }).tap()
  const catalog = page.locator('dialog.catalog')
  await catalog.getByRole('button', { name: 'public' }).tap()
  const groups = catalog.locator('.object-group > button')
  await expect(groups).toHaveText([
    /TABLES.*2/,
    'VIEWS',
    'PROCEDURES',
    'FUNCTIONS',
  ])
  expect(reads).toEqual(['schemas', 'tables.public'])
  for (const button of (await groups.all()).slice(1))
    await button.tap()
  const icons = [
    'table',
    'table',
    'eye',
    'layers',
    'terminal',
    'function-square',
  ]
  const rows = catalog.locator('.object-row')
  await expect(rows).toHaveCount(icons.length)
  for (const [index, name] of icons.entries()) {
    const icon = rows.nth(index).locator(`.i-lucide-${name}`)
    await expect(icon).toBeVisible()
    await expect(icon).not.toHaveCSS('mask-image', 'none')
    await expect(rows.nth(index)).toHaveCSS('height', '48px')
  }
  const orders = catalog.getByRole('button', { name: 'orders', exact: true })
  await orders.tap()
  const fields = catalog.locator('.field-row')
  await expect(fields).toHaveCount(2)
  expect(reads.at(-1)).toBe('columns.public.orders')
  await expect(fields.last()).toHaveCSS('height', '48px')
  await expect(fields.last().locator('.i-lucide-columns-3')).toBeVisible()
  const cellCenters = await fields.last().locator('span,small').evaluateAll(nodes => nodes.map((node) => {
    const { y, height } = node.getBoundingClientRect()
    return y + height / 2
  }))
  expect(Math.max(...cellCenters) - Math.min(...cellCenters)).toBeLessThan(1)
  await orders.tap()
  await expect(fields).toHaveCount(0)
  await catalog.getByRole('searchbox').fill('DAILY')
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveText(/daily_totals/)
  await catalog.getByRole('searchbox').fill('')
  await catalog.getByRole('button', { name: 'order_count', exact: true }).tap()
  await expect(page.locator('.cm-content')).toContainText('"public"."order_count"')
  expect(reads).toEqual([
    'schemas',
    'tables.public',
    'views.public',
    'procedures.public',
    'functions.public',
    'columns.public.orders',
  ])
})

test('object groups isolate failed reads and ignore columns from a previously selected table', async ({ page, tauri }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  let attempts = 0
  let finish = () => {}
  tauri.handle('mobile_read', ({ action }) => {
    const { kind, table } = action as { kind: string, table?: string }
    const result = (...rows: string[][]) => ({ columns: [], rows, truncated: false })
    if (kind === 'schemas')
      return result(['public'])
    if (kind === 'tables')
      return result(['first'], ['second'])
    if (kind === 'views') {
      if (!attempts++)
        throw new Error('failed')
      return result(['latest', 'VIEW'])
    }
    if (table === 'first') {
      return new Promise((resolve) => {
        finish = () => resolve(result(['stale', 'int']))
      })
    }
    if (table === 'second')
      return result(['current', 'text'])
    return result()
  })
  await connect(page)
  const catalog = page.locator('aside.catalog')
  const button = (name: string) => catalog.getByRole('button', { name, exact: true })
  await button('public').press('Enter')
  await button('first').tap()
  await expect(catalog.getByRole('status')).toBeVisible()
  await button('VIEWS').tap()
  await catalog.getByRole('alert').getByRole('button').tap()
  await expect(button('latest')).toBeVisible()
  await button('second').tap()
  await expect(catalog.locator('.field-row')).toContainText('current')
  finish()
  await expect(button('first')).toHaveAttribute('aria-expanded', 'false')
  await expect(catalog.locator('.field-row')).toHaveCount(1)
  await expect(catalog.locator('.field-row')).not.toContainText('stale')
  await expect(button('latest')).toBeVisible()
})
