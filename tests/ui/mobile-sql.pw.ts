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
  await page.locator('.main-heading button').tap()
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
  await page.getByRole('button', { name: 'Back' }).tap()
  await page.locator('.profile button').last().tap()
  await page.getByRole('button', { name: 'Disconnect' }).tap()
  await page.getByRole('button', { name: 'Confirm' }).tap()
  await page.locator('.profile button').first().tap()
  await expect(page.getByLabel('Username')).toHaveValue('')
})

async function connect(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.locator('.main-heading button').tap()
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
  await expect(page.locator('aside')).toHaveCount(0)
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
  await expect(page.locator('aside')).toBeVisible()
  await expect(page.locator('.database')).toHaveText('inventory')
  await connection('Archive').tap()
  await expect(page.locator('aside')).toHaveCount(0)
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
