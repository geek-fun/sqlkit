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
  await expect(page.locator('textarea')).toHaveValue('SELECT 1')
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
  await expect(page.locator('textarea')).toHaveValue('')
  await expect(page.locator('.grid-scroll')).toHaveCount(0)
  await page.locator('nav [aria-label="History"]').tap()
  await page.getByRole('button', { name: 'Favorites', exact: true }).tap()
  await page.locator('main .option').tap()
  await expect(page.locator('textarea')).toHaveValue('SELECT 1')
  await expect(page.locator('.database')).toHaveText('one')
  expect(queries).toEqual(['one'])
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
  await page.locator('textarea').fill('SELECT 123')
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
  await expect(page.locator('textarea')).toHaveValue('SELECT 123')
  await expect(page.locator('.results')).toHaveCount(0)
  await page.getByRole('button', { name: 'Back' }).tap()
  await page.locator('.profile button').last().tap()
  await page.getByRole('button', { name: 'Disconnect' }).tap()
  await page.getByRole('button', { name: 'Confirm' }).tap()
  await page.locator('.profile button').first().tap()
  await expect(page.getByLabel('Username')).toHaveValue('')
})
