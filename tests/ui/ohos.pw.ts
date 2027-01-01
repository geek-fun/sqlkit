import { expect, test } from './fixtures/app'
import { setupConnections, warehouse } from './fixtures/connections'

test.use({ userAgent: 'Mozilla/5.0 (PC; OpenHarmony 5.0) AppleWebKit/537.36 ArkWeb/1.0' })

for (const compact of [false, true]) {
  test.describe(compact ? 'Compact HarmonyOS PC' : 'HarmonyOS PC', () => {
    test.use({
      locale: compact ? 'zh-CN' : 'en-US',
      colorScheme: compact ? 'dark' : 'light',
      viewport: compact
        ? { width: 900, height: 600 }
        : { width: 1280, height: 800 },
      deviceScaleFactor: compact ? 1.5 : 1,
    })

    test('separates the free trial, paid orders and stopped renewal on HarmonyOS PC', async ({ page, tauri }, testInfo) => {
      setupConnections(tauri)
      await page.clock.install({
        time: new Date('2027-01-01T00:00:00Z'),
      })
      const email = 'pc@example.com'
      const until = '2027-03-30T10:00:00Z'
      const requests: unknown[] = []
      let active = false
      let renews = true
      let uncertain = false
      let catalogReads = 0
      tauri.handle('set_ohos_window_theme', () => null)
      tauri.handle('ohos_session', ({ request }) => (request as { action: string }).action === 'read'
        ? {
            userId: 'pc',
            email,
            username: email,
            refreshToken: 'lease',
          }
        : null)
      tauri.handle('rotate_session_now', () => ({ access_token: 'access', refresh_token: 'desktop-lease' }))
      tauri.handle('get_entitlement', () => null)
      tauri.handle('refresh_entitlement', () => ({
        sessionPhase: 'signed-in',
        cached: false,
        localUltimate: true,
        ultimateActive: true,
        billing: active
          ? {
              kind: 'subscription',
              huawei: true,
              trial: false,
              renews,
              until,
            }
          : { kind: 'trial', until },
        cloudExpiresAt: until,
        paidExpiresAt: active ? until : null,
        fetchedAtMs: Date.now(),
      }))
      tauri.handle('huawei_billing', ({ handle, owner, request }) => {
        expect(handle).toBeUndefined()
        expect(owner).toBe('pc')
        requests.push(request)
        const { action, sku } = request as { action: string, sku?: string }
        if (action === 'products') {
          catalogReads++
          if (catalogReads === 1)
            throw new Error('network')
          if (catalogReads === 2) {
            return {
              products: [],
              terms: ['month', 'year'],
              unavailable: 'storeSignIn',
            }
          }
          return {
            products: active
              ? []
              : [
                  { sku: 'm', period: 'month', price: '¥19.90' },
                  { sku: 'y', period: 'year', price: '¥199.00' },
                ],
          }
        }
        if (action === 'buy' && uncertain)
          throw new Error('network')
        if (action === 'buy' && sku === 'm')
          return { state: 'cancelled' }
        if (action === 'buy' || action === 'restore') {
          active = true
          return { state: 'verified' }
        }
        if (action === 'manage')
          renews = false
        return {
          state: action === 'manage'
            ? 'managed'
            : 'empty',
        }
      })
      await page.goto('/connections')
      await page.locator('.app-rail').getByTitle(email).click()
      await page.getByRole('menuitem', {
        name: compact ? '账户与订阅' : 'Account & Plan',
      }).click()
      const sheet = page.locator('.account-sheet')
      const plans = sheet.getByRole('button', {
        name: compact ? '查看订阅方案' : 'View subscriptions',
      })
      const recover = sheet.getByRole('button', {
        name: compact ? '恢复购买' : 'Restore purchases',
      })
      const manage = sheet.getByRole('button', {
        name: compact ? '管理订阅' : 'Manage subscription',
      })
      await expect(sheet.getByText(compact ? '旗舰版试用中' : 'Ultimate trial', { exact: true })).toBeVisible()
      await expect(sheet.getByText(/2027/)).toBeVisible()
      await expect(sheet.getByText(/到期不会扣费|won’t be charged/)).toBeVisible()
      await expect(sheet.getByText(/云同步|cloud sync/i)).toBeVisible()
      await expect(sheet.getByText(/SqlKit.*DocKit/)).toHaveCount(0)
      await expect(sheet.getByText('GEEKFUN Data Studio Ultimate')).toHaveCount(0)
      await expect(recover).toHaveCount(0)
      await expect(manage).toHaveCount(0)
      await sheet.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('pc-trial.png'),
      })
      await plans.press('Enter')
      await expect(sheet.getByRole('alert')).toContainText(compact ? '无法加载订阅方案' : 'Could not load subscriptions')
      await plans.click()
      await expect(sheet.getByRole('alert')).toContainText(compact ? '登录华为账号' : 'HUAWEI ID')
      await expect(sheet.getByRole('listitem')).toHaveText(compact
        ? ['连续包月', '连续包年']
        : ['Monthly subscription', 'Annual subscription'])
      await expect(sheet.getByRole('button', { name: /¥/ })).toHaveCount(0)
      expect(requests).not.toContainEqual({ action: 'restore' })
      expect(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      await sheet.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('pc-retry.png'),
      })
      await sheet.getByRole('button', {
        name: compact ? '重新加载价格' : 'Reload prices',
      }).press('Enter')
      await expect(sheet.getByRole('alert')).toHaveCount(0)
      await expect(sheet.getByRole('listitem')).toHaveCount(0)
      const monthly = sheet.getByRole('button', { name: /19\.90/ })
      await expect(monthly).toBeVisible()
      await expect(sheet.getByText(/SqlKit.*DocKit/)).toBeVisible()
      await expect(sheet.getByText(/Paid but still missing access|已付款但未生效/)).toBeVisible()
      await expect(sheet.getByText(/Renews automatically|到期自动续订/)).toBeVisible()
      expect(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('pc-billing.png'),
      })
      await monthly.click()
      await expect(sheet.getByText(/Purchase canceled|已取消购买/)).toBeVisible()
      await plans.click()
      await sheet.getByRole('button', { name: /199\.00/ }).press('Enter')
      await expect(sheet.getByText(/Auto-renewal is on|自动续订已开启/)).toBeVisible()
      await expect(plans).toHaveCount(0)
      await expect(recover).toHaveCount(0)
      await sheet.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('pc-renewal-on.png'),
      })
      await manage.click()
      await expect(sheet.getByText(/Auto-renewal is off|已关闭自动续订/)).toBeVisible()
      await expect(sheet.getByText(/2027/)).toBeVisible()
      await expect(recover).toHaveCount(0)
      await expect(plans).toHaveCount(0)
      await sheet.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('pc-renewal-off.png'),
      })
      expect(requests).toEqual(expect.arrayContaining([
        { action: 'resume' },
        { action: 'buy', sku: 'm' },
        { action: 'buy', sku: 'y' },
        { action: 'manage' },
      ]))
      expect(requests).not.toContainEqual({ action: 'restore' })
      active = false
      uncertain = true
      tauri.handle('refresh_entitlement', () => ({
        sessionPhase: 'signed-in',
        cached: false,
        localUltimate: true,
        ultimateActive: false,
        versionLocked: true,
        cloudExpiresAt: null,
        billing: { kind: 'ended' },
        fetchedAtMs: Date.now(),
      }))
      await page.evaluate(() => window.dispatchEvent(new Event('sqlkit-foreground')))
      await expect(sheet.getByText(/Cloud sync has stopped|云同步已停止/)).toBeVisible()
      await expect(sheet.getByText(/Subscription ended|订阅已结束/)).toBeVisible()
      await expect(sheet.getByText(/2027/)).toHaveCount(0)
      await expect(manage).toHaveCount(0)
      await expect(recover).toHaveCount(0)
      await sheet.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('pc-retained.png'),
      })
      await plans.click()
      await monthly.click()
      await expect(sheet.getByText(/Don’t pay again|请勿重复付款/)).toHaveCount(1)
      await expect(sheet.getByText(/到期不会扣费|won’t be charged/)).toHaveCount(0)
      await expect(monthly).toHaveCount(0)
      await expect(plans).toHaveCount(0)
      await expect(recover).toBeVisible()
      await sheet.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('pc-pending.png'),
      })
      await page.keyboard.press('Escape')
      await expect(sheet).toBeHidden()
    })

    test('shows localized database search and no SSL badge for local databases', async ({ page, tauri }) => {
      setupConnections(tauri)
      tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', () => null)
      tauri.handle('list_connections', () => [
        {
          ...warehouse,
          db_type: 'SQLite',
          database: ':memory:',
          ssl_mode: 'prefer',
        },
      ])
      await page.goto('/connections')
      await expect(page.getByRole('heading', { name: warehouse.name })).toBeVisible()
      await expect(page.getByText('SSL', { exact: true })).toHaveCount(0)
      await page.getByRole('button', {
        name: compact ? '添加新连接' : 'Add New Connection',
        exact: true,
      }).click()
      const form = page.getByRole('dialog', {
        name: compact ? '新建连接' : 'New Connection',
      })
      await form.getByRole('combobox', {
        name: compact ? '数据库类型' : 'Database Type',
      }).press('Enter')
      const search = page.getByPlaceholder(compact ? '搜索数据库类型…' : 'Search database types…')
      await search.fill('not-a-database')
      await expect(page.getByText(compact ? '没有匹配的数据库类型' : 'No matching database types')).toBeVisible()
      await search.fill('sqlite')
      await search.press('ArrowDown')
      await search.press('Enter')
      await expect(form.getByRole('combobox').first()).toContainText('SQLite')
    })

    test('completes SQL in a blank editor without sending the hint to the database', async ({ page, tauri }, testInfo) => {
      setupConnections(tauri)
      tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', () => null)
      let calls: Record<string, unknown>[] = []
      tauri.handle('execute_query', (args) => {
        calls = [...calls, args]
        return {
          status: 'success',
          data: {
            columns: ['id'],
            columnTypes: ['int'],
            rows: [
              { id: 42 },
            ],
          },
        }
      })
      tauri.handle('analyze_sql_editability_command', () => ({ editable: false }))
      await page.goto('/connections')
      await page.getByRole('heading', { name: warehouse.name }).dblclick()
      await page.getByText(compact ? '新建查询' : 'New Query', { exact: true }).click()
      const editor = page.locator('.sql-editor-container')
      const hint = editor.getByText(compact ? '在此输入 SQL，按 Ctrl+Enter 执行' : 'Write SQL here. Press Ctrl+Enter to run.')
      await expect(hint).toBeVisible()
      await editor.click()
      await page.keyboard.type('selec')
      await expect(hint).toBeHidden()
      await expect(page.getByRole('listbox').getByRole('option', { name: /^SELECT\b/ })).toBeVisible()
      await page.keyboard.press('Tab')
      await page.keyboard.insertText(' 42 AS id')
      await expect(editor.locator('.view-lines')).toHaveText('SELECT 42 AS id')
      await page.keyboard.press('Control+Enter')
      const results = page.locator('.query-result-panel')
      await expect(results.getByText('42', { exact: true }).first()).toBeVisible()
      expect(calls).toEqual([
        { connectionId: warehouse.id, database: 'inventory', sql: 'SELECT 42 AS id' },
      ])
      await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('editor.png'),
      })
    })

    test('shares the native title row and keeps SQL actions clear of window buttons', async ({ page, tauri }) => {
      setupConnections(tauri)
      tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', () => null)
      await page.goto('/connections')
      await expect(page.locator('html')).toHaveClass(/ohos-app/)
      await page.evaluate(() => document.documentElement.style.setProperty('--ohos-controls-width', '132px'))
      await page.getByRole('heading', { name: warehouse.name }).dblclick()
      await expect(page.locator('.query-tabs')).toHaveCount(0)
      await page.getByText(compact ? '新建查询' : 'New Query', { exact: true }).click()
      const row = page.locator('.query-command-row')
      const target = row.locator('.query-target')
      await expect(target).toHaveAttribute('title', 'Local Warehouse / inventory')
      await expect(page.locator('.app-main-bar')).toHaveCount(1)
      await expect(page.locator('.app-main-bar h1')).toHaveCount(0)
      await expect.poll(() => row.evaluate(element => element.getBoundingClientRect().height)).toBeLessThanOrEqual(36)
      const controlsFit = (selector: string) => page.locator(selector).evaluate(element =>
        Array.from(element.querySelectorAll('button')).every(button => button.getBoundingClientRect().right <= window.innerWidth - 132))
      expect(await controlsFit('.app-main-bar')).toBe(true)
      const actionsFit = () => row.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        const controls = Array.from(element.querySelectorAll('.query-editor-toolbar button, .new-query-button'))
        return controls.length >= 5 && controls.every((button) => {
          const box = button.getBoundingClientRect()
          return box.left >= rect.left - 1 && box.right <= rect.right + 1 && box.width >= 27
        })
      })
      expect(await actionsFit()).toBe(true)
      await page.getByRole('button', {
        name: compact ? '任务' : 'Tasks',
        exact: true,
      }).click()
      await expect(page.locator('.app-utility-pane--open')).toHaveCSS('width', compact ? '324px' : '420px')
      await expect.poll(() => controlsFit('.app-utility-pane-header')).toBe(true)
      await expect.poll(actionsFit).toBe(true)
      await expect(target).toBeVisible()
      const editor = page.locator('.sql-editor-container')
      await editor.click()
      await page.keyboard.insertText(`SELECT ${'item_id, '.repeat(15)}quantity FROM orders`)
      await expect.poll(() => editor.locator('.view-line').count()).toBeGreaterThan(1)
      await expect(editor.locator('.sql-execute-decoration')).toHaveCount(1)
    })

    test('keeps history status and actions readable beside Tasks', async ({ page, tauri }, testInfo) => {
      setupConnections(tauri)
      tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', () => null)
      await page.addInitScript(() => {
        localStorage.setItem('history', JSON.stringify({
          maxEntries: 500,
          entries: [
            {
              id: 'history-1',
              sql: 'SELECT item_id, quantity FROM orders WHERE id = 42',
              connectionId: 'warehouse',
              connectionName: 'Local Warehouse',
              database: 'inventory',
              timestamp: Date.now(),
              executionTime: 42,
              status: 'success',
              isFavorite: false,
            },
          ],
        }))
      })
      await page.goto('/history')
      const entry = page.locator('.history-entry')
      await expect(entry.locator('.history-status')).toContainText(compact ? '成功' : 'Success')
      await page.getByRole('button', {
        name: compact ? '任务' : 'Tasks',
        exact: true,
      }).click()
      await expect(page.locator('.app-utility-pane--open')).toHaveCSS('width', compact ? '324px' : '420px')
      await expect(entry.locator('.history-status')).toHaveCSS('white-space', 'nowrap')
      const status = entry.locator('.history-status')
      await expect(status).toBeInViewport({ ratio: 1 })
      const actions = entry.locator('.history-actions')
      await expect(actions.getByRole('button').last()).toBeInViewport({ ratio: 1 })
      await expect.poll(async () => {
        const label = await status.boundingBox()
        const buttons = await actions.boundingBox()
        return label && buttons && label.x + label.width <= buttons.x
      }).toBe(true)
      await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('history.png'),
      })
    })

    test('preserves column headers and announces zero rows', async ({ page, tauri }) => {
      setupConnections(tauri)
      tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', () => null)
      tauri.handle('get_table_data', () => ({
        columns: ['id'],
        columnTypes: ['int'],
        rows: [],
      }))
      tauri.handle('get_table_count', () => 0)
      await page.goto('/connections')
      await page.getByRole('heading', { name: warehouse.name }).dblclick()
      await page.getByRole('button', { name: 'orders', exact: true }).dblclick()
      const grid = page.locator('.data-table-view')
      await expect(grid.locator('thead').getByText('id', { exact: true })).toBeInViewport()
      await expect(grid.getByRole('status').getByText(compact ? '未找到行' : 'No rows found')).toBeInViewport()
    })

    test('keeps table switches with the tab and leaves filters usable beside Tasks', async ({ page, tauri }, testInfo) => {
      setupConnections(tauri)
      tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', () => null)
      await page.goto('/connections')
      await page.getByRole('heading', { name: warehouse.name }).dblclick()
      await page.getByRole('button', { name: 'orders', exact: true }).dblclick()
      const row = page.locator('.query-command-row')
      const views = row.locator('.table-view-tabs')
      const grid = page.locator('.data-table-view')
      const data = views.getByRole('button', {
        name: compact ? '数据' : 'Data',
        exact: true,
      })
      const schema = views.getByRole('button', {
        name: compact ? '结构' : 'Schema',
        exact: true,
      })
      await expect(page.getByText('ITEM-1000')).toBeVisible()
      await expect(views.getByRole('button')).toHaveCount(5)
      await expect.poll(() => row.evaluate(el => el.clientHeight)).toBeLessThanOrEqual(36)
      await expect(grid.locator('.table-toolbar')).toHaveCount(1)
      await schema.press('Enter')
      await expect(schema).toHaveAttribute('aria-pressed', 'true')
      await expect(grid.locator('.table-toolbar')).toHaveCount(0)
      await expect(grid.locator('.metadata-grid th').first()).toBeInViewport()
      await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('schema.png'),
      })
      await data.click()
      await expect(page.getByText('ITEM-1000')).toBeVisible()
      const fields = grid.locator('.table-field input')
      await expect(fields).toHaveCount(2)
      await fields.last().fill('id > 2')
      await page.getByRole('button', {
        name: compact ? '任务' : 'Tasks',
        exact: true,
      }).click()
      await expect(page.locator('.app-utility-pane--open')).toHaveCSS('width', compact ? '324px' : '420px')
      const toolbar = grid.locator('.table-data-actions')
      const controlsFit = () => toolbar.evaluate((el) => {
        const bounds = el.getBoundingClientRect()
        return Array.from(el.querySelectorAll('input,button')).every((control) => {
          const box = control.getBoundingClientRect()
          return box.left >= bounds.left && box.right <= bounds.right && (control.tagName !== 'INPUT' || box.width >= 110)
        })
      })
      await expect.poll(controlsFit).toBe(true)
      await expect(views.getByRole('button').last()).toBeInViewport({ ratio: 1 })
      await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('table-tasks.png'),
      })
      const columns = toolbar.getByRole('button', {
        name: compact ? '列' : 'Columns',
        exact: true,
      })
      await columns.click()
      const menu = page.getByRole('dialog', {
        name: compact ? '列' : 'Columns',
      })
      await expect(menu).toBeVisible()
      await expect.poll(async () => {
        const box = await menu.boundingBox()
        const bounds = await grid.boundingBox()
        return box && bounds && box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width
      }).toBe(true)
      await columns.press('Space')
      await expect(menu).toBeHidden()
      const pagination = grid.locator('.app-pagination')
      await expect.poll(() => pagination.locator('button.page-edge').evaluateAll((buttons) => {
        return buttons.length === 2 && buttons[0].offsetTop === buttons[1].offsetTop
      })).toBe(true)
      await columns.click()
      await schema.click()
      await data.press('Space')
      await expect(columns).toHaveAttribute('aria-expanded', 'false')
      await columns.press('Space')
      await menu.getByRole('button').first().press('Escape')
      await expect(menu).toBeHidden()
      await expect(columns).toBeFocused()
      await expect(fields.last()).toHaveValue('id > 2')
      await grid.locator('tbody input[type=checkbox]').first().check()
      await expect.poll(controlsFit).toBe(true)
    })

    test('retains the desktop workspace without desktop-only IPC', async ({ page, tauri }, testInfo) => {
      let darkButtons: boolean | undefined
      tauri.handle('ohos_session', () => null)
      tauri.handle('set_ohos_window_theme', ({ dark }) => {
        darkButtons = Boolean(dark)
      })
      setupConnections(tauri)
      const unsupported = new Set<string>()
      for (const command of ['plugin:updater|check', 'plugin:window|is_fullscreen', 'plugin:window|is_maximized'])
        tauri.handle(command, () => { unsupported.add(command) })
      tauri.handle('plugin:app|version', () => '1.0.0')
      tauri.handle('detect_system_proxy', () => null)
      tauri.handle('get_ai_permissions', () => ({
        connection_permissions: {},
        permission_defaults: { read: true },
      }))

      await page.goto('/connections')
      await expect(page.locator('html')).toHaveClass(/ohos-app/)
      await expect(page.locator('html')).not.toHaveClass(/touch-app/)
      const add = page.getByRole('button', {
        name: compact ? '添加新连接' : 'Add New Connection',
        exact: true,
      })
      await expect(page.locator('.connection-stat-icon')).toHaveCount(0)
      const sections = page.locator('.connection-sections > section')
      await expect(sections.first()).toHaveAccessibleName(compact ? 'SSH 配置档案' : 'SSH Profiles')
      await expect(sections.last()).toHaveAccessibleName(compact ? '已保存的连接' : 'Saved Connections')
      await expect(sections.last().getByRole('heading', { name: warehouse.name })).toBeInViewport()
      await expect(add).toHaveCount(1)
      await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('connections.png'),
      })
      await add.press('Enter')
      const form = page.getByRole('dialog', {
        name: compact ? '新建连接' : 'New Connection',
      })
      await form.getByRole('combobox').filter({ hasText: 'PostgreSQL' }).click()
      const list = page.getByRole('listbox')
      await expect(list).toContainText('MySQL')
      await expect(list).toContainText('Trino')
      await expect(list).not.toContainText(/Oracle|DuckDB|Cassandra|ScyllaDB/i)
      await list.getByRole('option', { name: 'SQLite', exact: true }).click()
      const open = form.getByRole('button', {
        name: compact ? '打开...' : 'Open...',
        exact: true,
      })
      await open.press('Enter')
      await expect(page.getByText(compact ? '当前鸿蒙版本暂不支持文件选择。' : 'File selection is not available in this HarmonyOS build.')).toBeVisible()
      await expect(open).toBeEnabled()
      await form.locator('.dialog-close-button').click()
      await expect(form).toBeHidden()
      await page.locator('.app-rail').getByRole('button', {
        name: compact ? '设置' : 'Settings',
        exact: true,
      }).click()
      await expect(page.getByRole('tab', {
        name: compact ? '常规' : 'General',
      })).toBeVisible()
      const tasks = page.getByRole('button', {
        name: compact ? '任务' : 'Tasks',
        exact: true,
      })
      await tasks.click()
      await expect(page.locator('.app-utility-pane--open')).toHaveCSS('width', compact ? '324px' : '420px')
      const languages = page.locator('.language-options label > span[id]')
      await expect(languages).toHaveCount(8)
      await expect.poll(() => languages.evaluateAll(labels => labels.every(label => label.scrollWidth <= label.clientWidth))).toBe(true)
      await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('settings-tasks.png'),
      })
      await tasks.click()
      await expect.poll(() => darkButtons).toBe(compact)
      await page.getByRole('button', {
        name: compact ? '亮色' : 'Dark',
        exact: true,
      }).click()
      await expect.poll(() => darkButtons).toBe(!compact)
      await page.getByRole('button', {
        name: compact ? '跟随系统' : 'System',
        exact: true,
      }).press('Enter')
      await expect.poll(() => darkButtons).toBe(compact)
      await expect(page.getByRole('tab', { name: /JRE|MCP/ })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Check Now|立即检查/ })).toHaveCount(0)
      await expect(page.locator('[data-tauri-drag-region], .app-main-bar--native-controls')).toHaveCount(0)
      const account = page.locator('.plan-actions')
      await expect(account.getByRole('button', {
        name: compact ? /登录/ : /Log in/,
      })).toHaveCount(1)
      await account.getByRole('button', {
        name: compact ? '登录' : 'Log in',
        exact: true,
      }).click()
      const sheet = page.locator('.account-sheet')
      await expect(sheet.locator('input[name=email]')).toBeVisible()
      await expect(sheet.getByText(/Google|Apple/)).toHaveCount(0)
      await sheet.locator('button[aria-pressed=false]').click()
      await expect(sheet.locator('input[name=code]')).toBeVisible()
      await expect(sheet.getByRole('checkbox')).not.toBeChecked()
      await expect(sheet.locator('button[type=submit]')).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(sheet).toBeHidden()
      expect([...unsupported]).toEqual([])
    })
  })
}

test('routes the PC plan menu and settings to Huawei while keeping ordinary browser links', async ({ page, tauri }) => {
  setupConnections(tauri)
  const links: unknown[] = []
  tauri.handle('huawei_billing', () => ({ state: 'empty' }))
  const email = 'pc@example.com'
  tauri.handle('ohos_session', ({ request }) => (request as { action: string }).action === 'read'
    ? {
        userId: 'pc',
        username: email,
        email,
        refreshToken: 'lease',
      }
    : null)
  tauri.handle('rotate_session_now', () => ({ access_token: 'access', refresh_token: 'next' }))
  tauri.handle('get_entitlement', () => null)
  tauri.handle('refresh_entitlement', () => ({ localUltimate: false, ultimateActive: false }))
  tauri.handle('set_ohos_window_theme', () => null)
  tauri.handle('plugin:app|version', () => '1.0.0')
  tauri.handle('detect_system_proxy', () => null)
  tauri.handle('get_ai_permissions', () => ({ connection_permissions: {}, permission_defaults: {} }))
  tauri.handle('open_ohos_link', (args) => {
    links.push(args)
    if (args.target === 'repository')
      throw new Error('Browser unavailable')
  })
  await page.goto('/connections')
  const rail = page.locator('.app-rail')
  await rail.getByRole('button', { name: 'GitHub' }).click()
  await expect(page.getByText(/Couldn.t open GitHub/)).toBeVisible()
  await rail.getByTitle(email).click()
  await page.getByRole('menuitem', { name: 'Account & Plan' }).press('Enter')
  const sheet = page.locator('.account-sheet')
  await expect(sheet.getByRole('button', { name: 'Restore purchases' })).toHaveCount(0)
  await expect(sheet.getByText('No active subscription.')).toBeVisible()
  await page.keyboard.press('Escape')
  await rail.getByTitle(email).click()
  await page.getByRole('menuitem', { name: 'GEEKFUN account' }).click()
  await rail.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('a[href="https://github.com/geek-fun/sqlkit"]').press('Enter')
  await page.locator('a[href="https://www.geekfun.club"]').click()
  await expect(page.locator('.compare-grid')).toBeVisible()
  await expect(page.locator('.compare-grid').getByText('MCP bridge')).toHaveCount(0)
  await expect(page.locator('.compare-grid').getByText(/Bulk import/)).toHaveCount(0)
  await page.locator('.plan-actions').getByRole('button', { name: 'Upgrade' }).click()
  await expect(sheet.getByRole('button', { name: 'View subscriptions' })).toBeVisible()
  await expect.poll(() => links).toEqual([
    { target: 'repository' },
    { target: 'account' },
    { target: 'repository' },
    { target: 'website' },
  ])
})

test('retries a cold start on reconnect and prevents duplicate menu sign-outs', async ({ page, tauri }) => {
  setupConnections(tauri)
  const email = 'pc@example.com'
  let release!: () => void
  const locked = new Promise<void>((resolve) => {
    release = resolve
  })
  let clears = 0
  tauri.handle('huawei_billing', () => ({ state: 'empty' }))
  let rotations = 0
  let hydrations = 0
  tauri.handle('set_ohos_window_theme', () => null)
  tauri.handle('ohos_session', async ({ request }) => {
    const { action } = request as { action: string }
    if (action === 'read') {
      return {
        userId: 'pc',
        username: email,
        email,
        refreshToken: 'lease',
      }
    }
    if (action === 'clear') {
      clears++
      await locked
    }
    return null
  })
  tauri.handle('rotate_session_now', () => {
    if (++rotations === 1)
      throw new Error('network')
    return { access_token: 'access', refresh_token: 'next' }
  })
  tauri.handle('get_entitlement', () => {
    hydrations++
    return null
  })
  tauri.handle('refresh_entitlement', () => ({ localUltimate: false, ultimateActive: false }))
  tauri.handle('revoke_session', () => null)
  await page.goto('/connections')
  await expect(page.getByText('Check your internet connection and try again.', { exact: true })).toBeVisible()
  expect(rotations).toBe(1)
  expect(hydrations).toBe(0)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const menu = page.locator('.app-rail').getByTitle(email)
  await menu.click()
  expect(hydrations).toBe(1)
  const logout = page.getByRole('menuitem', { name: 'Log out' })
  await logout.click()
  try {
    await expect.poll(() => clears).toBe(1)
    await menu.click()
    await expect(logout).toHaveAttribute('aria-disabled', 'true')
    await expect(logout).toHaveAttribute('aria-busy', 'true')
  }
  finally {
    release()
  }
  await expect(menu).toHaveCount(0)
  expect(clears).toBe(1)
  expect(rotations).toBe(2)
})

test('syncs a paid plan automatically on a new PC after sign-in or device replacement', async ({ page, tauri }) => {
  setupConnections(tauri)
  const actions: string[] = []
  let renews = true
  tauri.handle('huawei_billing', ({ request }) => {
    actions.push((request as { action: string }).action)
    return { state: 'empty' }
  })
  tauri.handle('get_entitlement', () => null)
  const writes: unknown[] = []
  let failClear!: () => void
  const locked = new Promise<void>((resolve) => {
    failClear = resolve
  })
  let firstClear = true
  tauri.handle('ohos_session', async ({ request }) => {
    writes.push(request)
    if ((request as { action: string }).action === 'clear' && firstClear) {
      firstClear = false
      await locked
      throw new Error('account_storage')
    }
    return null
  })
  tauri.handle('set_ohos_window_theme', () => null)
  tauri.handle('plugin:app|version', () => '1.0.0')
  tauri.handle('detect_system_proxy', () => null)
  tauri.handle('get_ai_permissions', () => ({ connection_permissions: {}, permission_defaults: {} }))
  const email = 'pc@example.com'
  const requests: unknown[] = []
  const refreshes: unknown[] = []
  const replacements: unknown[] = []
  const revocations: unknown[] = []
  let codeAttempts = 0
  tauri.handle('ohos_account', ({ request }) => {
    if ((request as { action: string }).action === 'code') {
      expect(request).toEqual({ action: 'code', email: 'other@example.com', register: true })
      if (++codeAttempts === 1)
        throw new Error('4290')
      return null
    }
    requests.push(request)
    const identity = { accountId: 'pc', email, handle: 'access' }
    return requests.length === 1
      ? { ...identity, refreshToken: 'pc-lease' }
      : {
          ...identity,
          limitInfo: {
            limit: 3,
            used: 3,
            devices: [
              {
                id: 'old',
                platform: 'ohos',
                name: 'Test laptop',
                status: 'active',
              },
            ],
          },
        }
  })
  tauri.handle('refresh_entitlement', (args) => {
    refreshes.push(args)
    const until = '2099-01-01T00:00:00Z'
    return {
      localUltimate: true,
      ultimateActive: true,
      ultimateExpiresAt: until,
      cloudExpiresAt: until,
      billing: {
        kind: 'subscription',
        huawei: true,
        trial: false,
        renews,
        until,
      },
      cached: false,
      sessionPhase: 'signed-in',
      fetchedAtMs: Date.now(),
    }
  })
  tauri.handle('revoke_session', args => revocations.push(args))
  let finishReplacement!: () => void
  const activation = new Promise<void>((resolve) => {
    finishReplacement = resolve
  })
  tauri.handle('activate_device', async (args) => {
    replacements.push(args)
    await activation
    return {
      refreshToken: 'replacement-lease',
      deviceId: 'here',
      used: 3,
      limit: 3,
    }
  })
  await page.route('https://console.geekfun.club/mobile-verification.html', route => route.fulfill({
    contentType: 'text/html',
    body: '<script>onmessage=e=>e.ports[0].postMessage({status:"verified",token:"challenge"})</script>',
  }))
  await page.goto('/connections')
  await page.locator('.app-rail').getByRole('button', { name: 'Settings', exact: true }).click()
  const plan = page.locator('.plan-actions')
  const login = async () => {
    await plan.getByRole('button', { name: 'Log in', exact: true }).click()
    const sheet = page.locator('.account-sheet')
    await sheet.locator('[name=email]').fill(email)
    await sheet.locator('[name=password]').fill('example-password')
    await sheet.locator('[type=submit]').click()
    await expect(sheet).toBeHidden()
  }
  await plan.getByRole('button', { name: 'Create account' }).click()
  const register = page.locator('.account-sheet')
  const recipient = register.locator('[name=email]')
  const send = register.getByRole('button', { name: 'Send code' })
  await recipient.fill('other@example.com')
  await send.click()
  await expect(register).toContainText('Too many attempts')
  await send.click()
  await expect(register).toContainText('Check your inbox')
  await register.locator('[name=code]').fill('123456')
  await recipient.fill(email)
  await expect(register).not.toContainText('Check your inbox')
  await expect(register.locator('[name=code]')).toHaveValue('')
  await expect(register.getByRole('button', { name: /^\d+ s$/ })).toBeDisabled()
  await page.keyboard.press('Escape')
  await login()
  await expect(plan).toContainText('Ultimate')
  tauri.handle('workspace_sync', ({ payload, access, refresh }) => {
    expect(payload).toMatchObject({ action: 'status', protocol: 1, accountId: 'pc' })
    expect([access, refresh]).toEqual(['access', 'pc-lease'])
    return { space: null, cloudExpiresAt: 'active' }
  })
  const workspace = page.locator('.workspace-sync')
  await workspace.getByRole('button', { name: 'Encrypted workspace' }).click()
  await expect(workspace.getByRole('button', { name: 'Set up sync' })).toBeVisible()
  await expect(page.getByText('Restore purchases')).toHaveCount(0)
  await workspace.getByRole('button', { name: 'Encrypted workspace' }).click()
  expect(requests).toEqual([
    {
      action: 'login',
      email,
      password: 'example-password',
      verification: 'challenge',
    },
  ])
  expect(refreshes[0]).toMatchObject({ token: 'access', refreshToken: 'pc-lease' })
  expect(await page.evaluate(() => localStorage.getItem('account'))).toBeNull()
  const logout = plan.getByRole('button', { name: 'Log out' })
  await logout.click()
  await expect.poll(() => writes.at(-1)).toEqual({ action: 'clear' })
  await expect(logout).toBeDisabled()
  await expect(page.getByText('Signed out', { exact: true })).toBeHidden()
  failClear()
  await expect(page.getByTestId('settings-feedback').getByRole('alert')).toContainText('Unlock your device and try again.')
  await expect(logout).toBeEnabled()
  expect(revocations).toEqual([])
  await logout.press('Enter')
  await expect.poll(() => revocations).toEqual([
    { refreshToken: 'pc-lease' },
  ])
  expect(writes).toEqual([
    { action: 'read' },
    {
      action: 'save',
      record: {
        userId: 'pc',
        email,
        username: email,
        refreshToken: 'pc-lease',
      },
    },
    { action: 'clear' },
    { action: 'clear' },
  ])
  await login()
  const dialog = page.locator('.device-replace-dialog')
  await expect(dialog).toContainText('HarmonyOS PC')
  await dialog.getByText('Cancel').click()
  await expect(plan).not.toContainText(email)
  await login()
  await expect(dialog).toBeVisible()
  expect(refreshes).toHaveLength(1)
  expect(replacements).toHaveLength(0)
  await dialog.getByText('Replace & Activate').click()
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  finishReplacement()
  await expect(plan).toContainText('Ultimate')
  await expect(page.getByText('Signed out', { exact: true })).toBeHidden()
  expect(replacements).toEqual([
    { token: 'access', refreshToken: null, replaceDeviceId: 'old' },
  ])
  expect(refreshes[1]).toMatchObject({ token: 'access', refreshToken: 'replacement-lease' })
  await plan.getByRole('button', { name: 'Account & Plan' }).press('Enter')
  const account = page.locator('.account-sheet')
  await expect(account).toContainText('Auto-renewal is on')
  await expect(account.getByRole('button', { name: 'Manage subscription' })).toBeVisible()
  await expect(account.getByRole('button', { name: /Restore purchases|View subscriptions/ })).toHaveCount(0)
  renews = false
  await page.evaluate(() => window.dispatchEvent(new Event('sqlkit-foreground')))
  await expect(account).toContainText('Auto-renewal is off')
  await expect(account).toContainText('2099')
  await expect(account.getByRole('button', { name: /Restore purchases|View subscriptions/ })).toHaveCount(0)
  expect(new Set(actions)).toEqual(new Set(['resume']))
})
