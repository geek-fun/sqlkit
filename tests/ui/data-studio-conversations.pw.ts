import type { Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { expect, test } from './fixtures/app'

type Conversation = {
  id: string
  title: string
  status: 'idle'
  created_at: number
  updated_at: number
  archived_at: number | null
  pinned_at: number | null
  title_customized: boolean
  sources: string
  permissions_mode: string
  model_id: null
}

type Handler = { handle: (command: string, handler: (args: Record<string, unknown>) => unknown) => void }

const setupConversations = async (page: Page, tauri: Handler, locale = 'enUS', theme = 'light') => {
  const now = Date.now()
  const accessToken = `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + 600 })).toString('base64url')}.example`
  await page.addInitScript(({ accessToken, locale, theme }) => {
    localStorage.setItem('account', JSON.stringify({ token: accessToken, username: 'Example' }))
    localStorage.setItem('lang', locale)
    localStorage.setItem('app', JSON.stringify({ themeType: theme }))
  }, { accessToken, locale, theme })

  const entitlement = {
    localUltimate: true,
    ultimateActive: true,
    fetchedAtMs: now,
    sessionPhase: 'signedIn',
  }
  tauri.handle('get_entitlement', () => entitlement)
  tauri.handle('refresh_entitlement', () => entitlement)
  tauri.handle('activate_device', () => ({ deviceId: 'example-device', limit: 5, used: 1 }))
  tauri.handle('list_connections', () => [])
  tauri.handle('list_ssh_profiles', () => [])
  tauri.handle('load_attached_sources', () => [])
  tauri.handle('load_confirmation_rules', () => [])
  let settings: unknown = {
    providers: [],
    chat: { archiveRetentionDays: 30 },
  }
  tauri.handle('store_get', ({ key }) => key === 'llmSettings'
    ? settings
    : null)
  tauri.handle('store_set', ({ key, value }) => {
    if (key === 'llmSettings')
      settings = value
  })
  const purges: unknown[] = []
  tauri.handle('purge_expired_archived_sessions', ({ retentionDays }) => {
    purges.push(retentionDays)
    return []
  })

  const conversation = (id: string, title: string, updatedAt: number, fields: Partial<Conversation> = {}): Conversation => ({
    id,
    title,
    status: 'idle',
    created_at: updatedAt,
    updated_at: updatedAt,
    archived_at: null,
    pinned_at: null,
    title_customized: false,
    sources: '[]',
    permissions_mode: 'Ask',
    model_id: null,
    ...fields,
  })
  const rows = new Map([
    [
      'legacy',
      conversation('legacy', 'New Chat', now - 172_800_000),
    ],
    [
      'recent',
      conversation('recent', 'Investigate query timeouts', now - 5 * 60_000),
    ],
    [
      'pinned',
      conversation('pinned', 'Review schema changes', now - 7_200_000, { pinned_at: now - 120_000 }),
    ],
    [
      'archived',
      conversation('archived', 'January cleanup', now - 3 * 86_400_000, { archived_at: now - 86_400_000 }),
    ],
  ])
  const update = (sessionId: unknown, patch: Partial<Conversation>) => {
    const id = String(sessionId)
    const row = rows.get(id)
    if (!row)
      throw new Error(`Missing conversation ${id}`)
    rows.set(id, {
      ...row,
      ...patch,
    })
  }
  tauri.handle('load_agent_sessions', () => [
    ...rows.values(),
  ])
  tauri.handle('load_session_messages', ({ sessionId }) => sessionId === 'legacy'
    ? [
        {
          id: 'legacy-user',
          session_id: sessionId,
          role: 'user',
          content: '## Inspect index usage',
          created_at: rows.get('legacy')?.created_at,
        },
      ]
    : [])
  tauri.handle('rename_agent_session', ({ sessionId, title, customized }) => {
    update(sessionId, {
      title: String(title),
      title_customized: Boolean(customized),
    })
    return String(title)
  })
  tauri.handle('set_session_pinned', ({ sessionId, pinned }) => {
    const pinned_at = pinned ? now : null
    update(sessionId, { pinned_at })
    return pinned_at
  })
  tauri.handle('set_session_archived', ({ sessionId, archived }) => {
    const archived_at = archived ? now : null
    update(sessionId, archived
      ? { archived_at, pinned_at: null }
      : { archived_at })
    return archived_at
  })
  const deletes: string[] = []
  let failNextDelete = false
  tauri.handle('delete_agent_session', ({ sessionId }) => {
    if (failNextDelete) {
      failNextDelete = false
      throw new Error('Database is read-only')
    }
    deletes.push(String(sessionId))
    rows.delete(String(sessionId))
  })
  return {
    rows,
    purges,
    deletes,
    failDelete: () => {
      failNextDelete = true
    },
    getSettings: () => settings,
  }
}

test('shows the Recent section and borderless New Chat when all conversations are recent', async ({ page, tauri }, testInfo) => {
  const { rows } = await setupConversations(page, tauri)
  rows.delete('pinned')
  rows.delete('archived')
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/data-studio')

  const sidebar = page.getByRole('complementary', { name: 'Conversations' })
  await expect(sidebar.getByRole('heading', { name: 'Recent', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('list', { name: 'Recent' })).toContainText('Investigate query timeouts')
  await expect(sidebar.getByRole('button', { name: /^(Pinned|Archived)/ })).toHaveCount(0)
  const newChat = sidebar.getByRole('button', { name: 'New Chat', exact: true })
  await expect(newChat).toHaveCSS('border-top-width', '0px')
  await sidebar.screenshot({
    path: testInfo.outputPath('recent-only-sidebar.png'),
    animations: 'disabled',
  })
  await newChat.focus()
  await newChat.press('Enter')
  await expect(page.getByRole('heading', { name: 'New Chat', exact: true })).toBeVisible()
})

test('keeps the latest Data Studio message in view through layout changes unless reading history', async ({ page, tauri }) => {
  await setupConversations(page, tauri)
  tauri.handle('load_session_messages', ({ sessionId }) => {
    if (sessionId !== 'recent' && sessionId !== 'pinned')
      return []
    const paragraphs = Array.from({ length: 50 }, (_, index) => `Query plan observation ${index + 1}.`)
    return [
      {
        id: `${sessionId}-assistant`,
        session_id: sessionId,
        role: 'assistant',
        content: [...paragraphs, `Latest answer in ${sessionId}`].join('\n\n'),
        created_at: Date.now(),
      },
    ]
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/data-studio')

  const transcript = page.locator('.chat-messages-stage [data-radix-scroll-area-viewport]')
  const latest = page.getByText('Latest answer in recent', { exact: true })
  const distanceToBottom = () => transcript.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)
  await expect(latest).toBeInViewport()
  await expect.poll(distanceToBottom).toBeLessThanOrEqual(1)

  await page.setViewportSize({ width: 900, height: 600 })
  await expect.poll(distanceToBottom).toBeLessThanOrEqual(1)
  await expect(latest).toBeInViewport()

  await transcript.hover()
  await page.mouse.wheel(0, -450)
  await expect.poll(distanceToBottom).toBeGreaterThan(400)
  const readingPosition = await transcript.evaluate(el => el.scrollTop)
  const previousHeight = await transcript.evaluate(el => el.clientHeight)
  await page.setViewportSize({ width: 900, height: 700 })
  await expect.poll(() => transcript.evaluate(el => el.clientHeight)).toBeGreaterThan(previousHeight)
  await expect.poll(() => transcript.evaluate(el => el.scrollTop)).toBe(readingPosition)
  await expect(latest).not.toBeInViewport()

  await page.getByRole('button', { name: /^Review schema changes/ }).press('Enter')
  await expect(page.getByText('Latest answer in pinned', { exact: true })).toBeInViewport()
  await expect.poll(distanceToBottom).toBeLessThanOrEqual(1)
})

;(['enUS', 'zhCN'] as const).forEach((locale) => {
  test.describe(`Archived conversations in ${locale}`, () => {
    const chinese = locale === 'zhCN'
    test.use({
      viewport: chinese
        ? { width: 1024, height: 680 }
        : { width: 1280, height: 800 },
      deviceScaleFactor: chinese ? 1.25 : 1,
    })

    test('keeps archived sources visible without edit or continue prompts', async ({ page, tauri }, testInfo) => {
      const { rows } = await setupConversations(page, tauri, locale, chinese ? 'dark' : 'light')
      const recent = rows.get('recent')!
      rows.set('recent', {
        ...recent,
        sources: JSON.stringify([
          {
            sourceId: 'db',
            alias: 'Inventory',
            kind: 'database',
            databaseType: 'MYSQL',
          },
        ]),
      })
      tauri.handle('store_get', ({ key }) => key === 'llmSettings'
        ? {
            providers: [
              {
                id: 'local',
                name: 'Local',
                enabled: true,
                models: ['test-model'],
              },
            ],
          }
        : null)
      tauri.handle('get_available_tools', () => JSON.stringify({ tools: [], metadata: {} }))
      tauri.handle('get_agent_context_usage', () => null)
      tauri.handle('get_ai_context', () => ({ schema: '', effectivePermissions: {}, readableConnectionIds: [] }))
      tauri.handle('run_agent_loop', ({ sessionId }) => page.evaluate(async (session_id) => {
        const { invoke } = (window as Window & { __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<void> } }).__TAURI_INTERNALS__
        await invoke('plugin:event|emit', {
          event: 'agent-loop-delta',
          payload: { session_id, content: 'Partial result' },
        })
        await invoke('plugin:event|emit', {
          event: 'agent-loop-output-truncated',
          payload: { session_id },
        })
        await invoke('plugin:event|emit', {
          event: 'agent-loop-done',
          payload: { session_id },
        })
      }, String(sessionId)))
      await page.goto('/data-studio')
      const chip = page.locator('.source-chip').filter({ hasText: 'Inventory' })
      await expect(chip).toBeEnabled()
      const input = page.locator('textarea.chat-textarea')
      await input.fill('Describe the source')
      await input.press('Enter')
      const prompt = page.getByText(/模型已达到输出上限|Ask it to continue/)
      await expect(prompt).toBeVisible()
      await expect(page.getByText('Partial result')).toBeVisible()
      tauri.handle('load_session_messages', ({ sessionId }) => sessionId === recent.id
        ? [
            {
              id: 'question',
              role: 'user',
              content: 'Describe the source',
              session_id: recent.id,
              created_at: recent.created_at,
            },
            {
              id: 'reply',
              role: 'assistant',
              content: 'Partial result',
              session_id: recent.id,
              created_at: recent.created_at + 1,
            },
          ]
        : [])
      await page.getByRole('button', { name: /^(Conversation actions|对话操作) \(Investigate query timeouts\)/ }).click()
      await page.getByRole('menuitem', {
        name: chinese ? '归档' : 'Archive',
        exact: true,
      }).click()
      await page.getByRole('button', { name: /^(Archived|已归档)/ }).click()
      await page.getByRole('button', { name: /^Investigate query timeouts/ }).click()

      await expect(input).toBeDisabled()
      await expect(page.getByText('Partial result')).toBeVisible()
      await expect(prompt).toHaveCount(0)
      await expect(chip).toBeDisabled()
      await expect(chip).toHaveAttribute('title', 'Inventory')
      await expect(chip.locator('.source-chip-edit')).toHaveCount(0)
      await chip.hover()
      await expect(chip).toHaveCSS('cursor', 'default')
      await expect(chip).toBeInViewport()
      await page.screenshot({
        path: testInfo.outputPath(`archived-source-${locale}.png`),
        animations: 'disabled',
      })

      const unarchive = page.getByRole('button', {
        name: chinese ? '取消归档' : 'Unarchive',
        exact: true,
      })
      await expect(unarchive).toBeInViewport()
      await unarchive.press('Enter')
      await expect(prompt).toBeVisible()
      await expect(chip).toBeEnabled()
      await expect(chip).toHaveAttribute('title', chinese ? '修改数据源' : 'Modify Datasource')
      await expect(chip.locator('.source-chip-edit')).toBeVisible()
    })
  })
})

test('runs the conversation lifecycle through Data Studio', async ({ page, tauri }) => {
  const { deletes, purges, failDelete } = await setupConversations(page, tauri)
  await page.goto('/data-studio')
  const header = page.locator('header').first()
  const sidebar = page.getByRole('complementary', { name: 'Conversations' })
  await expect(sidebar.getByRole('button', { name: 'New Chat', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Investigate query timeouts' })).toBeVisible()
  await expect.poll(() => purges).toContain(30)

  const legacy = sidebar.getByRole('button', { name: /^Inspect index usage/ })
  const time = legacy.locator('time')
  const oldTimestamp = await time.getAttribute('title')
  await legacy.click()
  await expect(page.getByRole('heading', { name: 'Inspect index usage' })).toBeVisible()
  await expect(time).toHaveAttribute('title', oldTimestamp!)
  await expect(sidebar.getByRole('list', { name: 'Recent' }).locator('li').first()).toContainText('Investigate query timeouts')

  await sidebar.getByRole('button', { name: 'Conversation actions (Inspect index usage)' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const rename = sidebar.getByRole('textbox', { name: 'Rename' })
  await expect(rename).toBeFocused()
  await rename.fill('Discard this draft')
  await rename.press('Escape')
  await expect(page.getByRole('heading', { name: 'Inspect index usage' })).toBeVisible()
  await sidebar.getByRole('button', { name: 'Conversation actions (Inspect index usage)' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await rename.fill('Audit indexes')
  await rename.press('Enter')
  await expect(page.getByRole('heading', { name: 'Audit indexes' })).toBeVisible()

  await sidebar.getByRole('button', { name: 'Conversation actions (Audit indexes)' }).click()
  await page.getByRole('menuitem', { name: 'Pin', exact: true }).click()
  await expect(sidebar.getByRole('list', { name: 'Pinned' })).toContainText('Audit indexes')
  await sidebar.getByRole('button', { name: 'Conversation actions (Audit indexes)' }).click()
  await page.getByRole('menuitem', { name: 'Archive', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Investigate query timeouts' })).toBeVisible()

  const archive = sidebar.getByRole('button', { name: /^Archived/ })
  await expect(archive).toHaveAttribute('aria-expanded', 'false')
  await archive.click()
  await sidebar.getByRole('button', { name: /^Audit indexes/ }).click()
  await expect(page.getByText('This conversation is archived')).toBeVisible()
  await expect(page.locator('textarea.chat-textarea')).toBeDisabled()
  await page.getByRole('button', { name: 'Unarchive', exact: true }).click()
  await expect(page.locator('textarea.chat-textarea')).toBeEnabled()

  await sidebar.getByRole('button', { name: 'Conversation actions (Audit indexes)' }).click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete conversation?' })
  await expect(dialog).toContainText('"Audit indexes"')
  await expect(dialog).toContainText('all of its messages')
  failDelete()
  await dialog.getByRole('button', { name: /^Delete/ }).click()
  await expect(page.getByText('Database is read-only')).toBeVisible()
  await expect(dialog).toBeVisible()
  expect(deletes).toEqual([])
  await dialog.getByRole('button', { name: /^Delete/ }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => deletes).toEqual(['legacy'])

  await header.getByRole('button', { name: 'Hide sidebar' }).click()
  await expect(header.getByRole('button', { name: 'Show sidebar' })).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('button', { name: 'New Chat', exact: true })).toHaveCount(0)
  await page.reload()
  await expect(header.getByRole('button', { name: 'Show sidebar' })).toBeVisible()
  await header.getByRole('button', { name: 'Show sidebar' }).click()
  await sidebar.getByRole('button', { name: 'New Chat', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'New Chat', exact: true })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Hide sidebar' })).toBeVisible()
})

test('opens archived history in the AI Assistant and saves retention through its settings link', async ({ page, tauri }) => {
  const { getSettings } = await setupConversations(page, tauri)
  await page.goto('/connections')
  await page.getByRole('button', { name: 'AI Assistant', exact: true }).click()
  const pane = page.locator('#app-utility-pane')
  const assistant = pane.locator('.ai-assistant-resizable')
  await pane.getByTitle('History', { exact: true }).click()
  const drawer = assistant.locator('.ai-assistant-history-overlay')
  await drawer.getByRole('button', { name: /^Archived/ }).click()
  await drawer.getByRole('button', { name: /^January cleanup/ }).click()
  await expect(drawer).toBeHidden()
  await expect(assistant.getByText('This conversation is archived')).toBeVisible()
  await expect(assistant.locator('textarea')).toBeDisabled()
  await pane.getByTitle('History', { exact: true }).click()
  await expect(drawer.getByRole('button', { name: /^Archived/ })).toHaveAttribute('aria-expanded', 'false')
  await expect(drawer.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  await drawer.getByRole('button', { name: /^Archived/ }).click()
  await expect(drawer.getByRole('button', { name: /^January cleanup/ })).toHaveAttribute('aria-current', 'true')
  await drawer.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page).toHaveURL('/settings?tab=ai')
  const select = page.getByRole('combobox', { name: 'Auto-delete archived chats' })
  await expect(select).toContainText('30 days')
  await select.click()
  await page.getByRole('option', { name: 'Never' }).click()
  await expect.poll(getSettings).toMatchObject({
    chat: { archiveRetentionDays: 0 },
  })
})

test('docks AI Assistant and Tasks next to the workspace with one shared width', async ({ page, tauri }, testInfo) => {
  await setupConversations(page, tauri)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/connections')
  const workspace = page.getByRole('main')
  const assistant = page.getByRole('button', { name: 'AI Assistant', exact: true })
  const tasks = page.getByRole('button', { name: 'Tasks', exact: true })
  const pane = page.locator('#app-utility-pane')
  const titlebar = page.getByRole('banner')
  const closedWorkspace = (await workspace.boundingBox())!
  expect(closedWorkspace.y).toBe(0)
  expect(closedWorkspace.x).toBe(52)
  expect(closedWorkspace.x + closedWorkspace.width).toBe(1280)
  await expect(titlebar.getByRole('button', { name: 'AI Assistant' })).toBeVisible()
  await expect(titlebar.getByRole('button', { name: 'Tasks', exact: true })).toBeVisible()
  await expect(assistant).toHaveAttribute('aria-expanded', 'false')
  await expect(pane).toHaveCSS('width', '0px')
  await expect(pane).toHaveAttribute('aria-hidden', 'true')
  await expect(pane).toHaveAttribute('inert', '')
  await expect(page.getByRole('complementary', { name: 'AI Assistant' })).toHaveCount(0)

  await assistant.click()
  await expect(assistant).toHaveAttribute('aria-expanded', 'true')
  await expect(tasks).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('complementary', { name: 'AI Assistant' })).toBeVisible()
  await expect(titlebar.getByRole('button', { name: 'AI Assistant' })).toHaveCount(0)
  await expect(titlebar.getByRole('button', { name: 'Tasks', exact: true })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'AI Assistant', exact: true })).toBeVisible()
  await expect(pane.getByRole('button', { name: 'Tasks', exact: true })).toBeVisible()
  await expect(workspace.locator('#app-utility-pane')).toHaveCount(0)
  await expect(pane).toHaveCSS('width', '420px')
  await expect(pane).toHaveCSS('border-radius', '8px')
  await expect(workspace).toHaveCSS('border-top-right-radius', '8px')
  await expect(workspace).toHaveCSS('border-bottom-left-radius', '8px')
  const openWorkspace = (await workspace.boundingBox())!
  const openPane = (await pane.boundingBox())!
  expect(openPane.y).toBe(0)
  expect(openPane.y).toBe(openWorkspace.y)
  expect(openPane.x - openWorkspace.x - openWorkspace.width).toBe(4)
  expect(openPane.x + openPane.width).toBe(1280)
  const dividerColor = await page.locator('aside.app-rail').evaluate(rail => getComputedStyle(rail).borderRightColor)
  const paneSurface = pane.locator('.app-utility-pane-surface')
  for (const side of ['top', 'right', 'bottom', 'left']) {
    await expect(paneSurface).toHaveCSS(`border-${side}-style`, 'solid')
    await expect(paneSurface).toHaveCSS(`border-${side}-width`, /^(?:0\.5|1)px$/)
    await expect(paneSurface).toHaveCSS(`border-${side}-color`, dividerColor)
  }
  const workspaceSeam = await workspace.evaluate((element) => {
    const style = getComputedStyle(element, '::after')
    return { opacity: style.opacity, borderRightColor: style.borderRightColor }
  })
  expect(workspaceSeam).toEqual({ opacity: '1', borderRightColor: dividerColor })
  await expect(pane.locator('header')).toHaveCSS('border-bottom-style', 'solid')
  await expect(pane.locator('header')).toHaveCSS('border-bottom-width', /^(?:0\.5|1)px$/)
  await expect(pane.locator('header')).toHaveCSS('border-bottom-color', dividerColor)
  await page.screenshot({
    path: testInfo.outputPath('utility-pane-assistant.png'),
    animations: 'disabled',
  })

  const resize = pane.getByRole('separator', { name: 'Resize AI Assistant' })
  await resize.press('ArrowLeft')
  await expect(pane).toHaveCSS('width', '436px')
  await tasks.click()
  await expect(assistant).toHaveAttribute('aria-expanded', 'false')
  await expect(tasks).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('complementary', { name: 'Tasks' })).toBeVisible()
  await expect(pane).toHaveCSS('width', '436px')
  await expect(pane.getByText('No transfer tasks')).toBeVisible()

  await page.setViewportSize({ width: 900, height: 600 })
  await expect(pane).toHaveCSS('width', '324px')
  await expect(workspace).toHaveCSS('width', '520px')
  await expect(workspace.locator('.connection-stat-icon').first()).toBeHidden()
  await expect(tasks).toBeInViewport()
  await page.screenshot({
    path: testInfo.outputPath('utility-pane-tasks-compact.png'),
    animations: 'disabled',
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(pane).toHaveCSS('width', '436px')
  await pane.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(titlebar.getByRole('button', { name: 'Tasks', exact: true })).toBeFocused()
  await expect(tasks).toHaveAttribute('aria-expanded', 'false')
  await expect(pane).toHaveCSS('width', '0px')
  await expect(pane).toHaveAttribute('aria-hidden', 'true')
  await expect(pane).toHaveAttribute('inert', '')
  expect(await workspace.boundingBox()).toEqual(closedWorkspace)
})

test('eases the utility pane through intermediate widths, drags 1:1, and respects reduced motion', async ({ page, tauri }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await setupConversations(page, tauri)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/connections')

  const pane = page.locator('#app-utility-pane')
  const tasks = page.getByRole('button', { name: 'Tasks', exact: true })
  await expect(pane).toHaveCSS('width', '0px')

  const openSample = await tasks.evaluate(async (button) => {
    const utility = document.getElementById('app-utility-pane')!
    const track = utility.parentElement!
    const main = track.querySelector('main')!
    button.click()
    await new Promise(requestAnimationFrame)

    const transition = track.getAnimations().find(animation =>
      animation instanceof CSSTransition && animation.transitionProperty === 'grid-template-columns',
    )
    if (!transition)
      throw new Error('Expected a grid-template-columns transition when opening the utility pane')

    const duration = Number(transition.effect!.getTiming().duration)
    transition.pause()
    transition.currentTime = duration / 2
    const paneRect = utility.getBoundingClientRect()
    const mainRect = main.getBoundingClientRect()
    const gap = paneRect.x - mainRect.x - mainRect.width
    transition.finish()
    return { duration, width: paneRect.width, gap }
  })

  expect(openSample.duration).toBe(320)
  expect(openSample.width).toBeGreaterThan(0)
  expect(openSample.width).toBeLessThan(420)
  expect(openSample.gap).toBeGreaterThan(0)
  expect(openSample.gap).toBeLessThan(4)
  await expect(pane).toHaveCSS('width', '420px')

  const resize = pane.getByRole('separator', { name: 'Resize Tasks' })
  const handleBounds = (await resize.boundingBox())!
  await page.mouse.move(handleBounds.x + handleBounds.width / 2, handleBounds.y + handleBounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(handleBounds.x + handleBounds.width / 2 - 40, handleBounds.y + handleBounds.height / 2, { steps: 4 })
  const duringDrag = await pane.evaluate((utility) => {
    const track = utility.parentElement!
    return {
      width: Math.round(utility.getBoundingClientRect().width),
      transitionProperty: getComputedStyle(track).transitionProperty,
      runningTransitions: track.getAnimations().filter(animation =>
        animation instanceof CSSTransition && animation.transitionProperty === 'grid-template-columns',
      ).length,
    }
  })
  await page.mouse.up()
  expect(duringDrag.width).toBe(460)
  expect(duringDrag.transitionProperty).toBe('none')
  expect(duringDrag.runningTransitions).toBe(0)

  const closeButton = pane.getByRole('button', { name: 'Close', exact: true })
  const closeSample = await closeButton.evaluate(async (button) => {
    const utility = document.getElementById('app-utility-pane')!
    const track = utility.parentElement!
    const main = track.querySelector('main')!
    button.click()
    await new Promise(requestAnimationFrame)

    const transition = track.getAnimations().find(animation =>
      animation instanceof CSSTransition && animation.transitionProperty === 'grid-template-columns',
    )
    if (!transition)
      throw new Error('Expected a grid-template-columns transition when closing the utility pane')

    const duration = Number(transition.effect!.getTiming().duration)
    transition.pause()
    transition.currentTime = duration / 2
    const paneRect = utility.getBoundingClientRect()
    const mainRect = main.getBoundingClientRect()
    const gap = paneRect.x - mainRect.x - mainRect.width
    const teleportTargetAttached = Boolean(document.getElementById('app-pane-header-actions'))
    transition.finish()
    return {
      duration,
      width: paneRect.width,
      gap,
      teleportTargetAttached,
    }
  })

  expect(closeSample.duration).toBe(280)
  expect(closeSample.width).toBeGreaterThan(0)
  expect(closeSample.width).toBeLessThan(460)
  expect(closeSample.gap).toBeGreaterThan(0)
  expect(closeSample.gap).toBeLessThan(4)
  expect(closeSample.teleportTargetAttached).toBe(true)
  await expect(pane).toHaveCSS('width', '0px')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(tasks).toBeFocused()
  await tasks.press('Enter')
  expect((await pane.boundingBox())?.width).toBe(460)
  await pane.getByRole('button', { name: 'Close', exact: true }).click()
  expect((await pane.boundingBox())?.width).toBe(0)
  await expect(tasks).toBeFocused()
})

test('anchors Windows controls at the far right of the main bar without macOS insets', async ({ page, tauri }, testInfo) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      __TAURI_OS_PLUGIN_INTERNALS__: { platform: 'windows' },
    })
  })
  await setupConversations(page, tauri, 'enUS', 'dark')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/connections')

  const mainBar = page.getByRole('banner')
  const heading = mainBar.getByRole('heading', { name: 'Connections', exact: true })
  const rail = page.locator('aside.app-rail')
  const railTopInset = rail.locator('> div').first()
  await expect(railTopInset).toHaveCSS('height', '0px')
  const [barBounds, headingBounds] = await Promise.all([
    mainBar.boundingBox(),
    heading.boundingBox(),
  ])
  expect(headingBounds!.x - barBounds!.x).toBe(12)

  // WindowControls renders 3 buttons of 44px each (132px total) flush to the right of main bar
  const closeWindowButton = mainBar.locator('button').last()
  const closeBoundsClosed = (await closeWindowButton.boundingBox())!
  expect(closeBoundsClosed.x + closeBoundsClosed.width).toBe(1280)

  await page.getByRole('button', { name: 'Tasks', exact: true }).click()
  await expect(page.locator('#app-utility-pane')).toHaveCSS('width', '420px')
  const mainBarOpenBounds = (await mainBar.boundingBox())!
  const closeBoundsOpen = (await closeWindowButton.boundingBox())!
  expect(closeBoundsOpen.x + closeBoundsOpen.width).toBeCloseTo(mainBarOpenBounds.x + mainBarOpenBounds.width)
  await page.screenshot({
    path: testInfo.outputPath('windows-dark-utility-pane.png'),
    animations: 'disabled',
  })
})

;(['enUS', 'zhCN'] as const).forEach((locale) => {
  test(`fits the Data Studio layout in ${locale}`, async ({ page, tauri }, testInfo) => {
    await setupConversations(page, tauri, locale, locale === 'zhCN'
      ? 'dark'
      : 'light')
    await page.goto('/data-studio')
    const main = page.getByRole('main')
    const header = page.getByRole('banner')
    const toggle = header.locator('[aria-controls="data-studio-conversations"]')
    const aside = page.locator('#data-studio-conversations')
    const composer = page.locator('textarea.chat-textarea')
    const pane = page.locator('.conversation-pane')
    const heading = header.getByRole('heading')
    const aiButton = page.getByRole('button', {
      name: locale === 'zhCN'
        ? 'AI 助手'
        : 'AI Assistant',
      exact: true,
    })
    const expectedTooltip = locale === 'zhCN'
      ? 'AI 助手（当前已在 Data Studio 中）'
      : 'AI Assistant (already in Data Studio)'
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(aiButton).toBeVisible()
    await expect(aiButton).toBeDisabled()
    await expect(aiButton).toHaveAttribute('aria-disabled', 'true')
    await aiButton.focus()
    await expect(aiButton).toBeFocused()
    await expect(page.getByRole('tooltip', { name: expectedTooltip })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.locator('.ai-assistant-resizable')).toHaveCount(0)
    await aiButton.hover()
    await expect(page.getByRole('tooltip', { name: expectedTooltip })).toBeVisible()
    await aiButton.click({ force: true })
    await expect(page.locator('.ai-assistant-resizable')).toHaveCount(0)
    await aiButton.evaluate(element => (element as HTMLElement).blur())
    await page.mouse.move(0, 0)
    await expect(aside.getByRole('button', { name: /^Review schema changes/ })).toBeVisible()
    await aside.getByRole('button', { name: /^Inspect index usage/ }).click()
    const userBubble = page.locator('.message-bubble.message-user .user-content').first()
    await expect(userBubble).toBeVisible()
    await expect(userBubble).toHaveCSS('border-radius', '20px')
    await expect(userBubble).toHaveCSS('background-image', /linear-gradient/)
    await expect(userBubble).toHaveCSS('backdrop-filter', /blur\(12px\)/)
    await expect(userBubble).not.toHaveCSS('box-shadow', 'none')
    await expect(header).toHaveCSS('height', '40px')
    await expect(header).toHaveCSS('border-bottom-width', '0px')
    const titleSeparator = await header.evaluate(bar => getComputedStyle(bar, '::after').content)
    expect(titleSeparator).toBe('none')
    const appRail = page.locator('aside.app-rail')
    await expect(appRail).toHaveCSS('border-right-color', 'rgba(0, 0, 0, 0)')
    const railBg = await appRail.evaluate(element => getComputedStyle(element).backgroundColor)
    await expect(aside).toHaveCSS('background-color', railBg)
    await expect(main).toHaveCSS('background-color', railBg)
    await expect(main).toHaveCSS('border-top-left-radius', '0px')
    await expect(main).toHaveCSS('border-bottom-left-radius', '0px')
    await expect(pane).toHaveCSS('border-top-width', '0px')
    await expect(pane).toHaveCSS('border-left-style', 'solid')
    await expect(pane).toHaveCSS('border-left-width', /^(?:0\.5|1)px$/)
    await expect(pane).toHaveCSS('border-bottom-left-radius', '8px')
    const leadingTrack = header.locator('.app-main-bar-leading')
    const mainTrackHeader = header.locator('.app-main-bar-main')
    const paneBg = await pane.evaluate(element => getComputedStyle(element).backgroundColor)
    expect(paneBg).not.toBe(railBg)
    await expect(mainTrackHeader).toHaveCSS('background-color', paneBg)
    await expect(mainTrackHeader).toHaveCSS('border-left-style', 'solid')
    await expect(mainTrackHeader).toHaveCSS('border-left-width', /^(?:0\.5|1)px$/)
    await expect(mainTrackHeader).toHaveCSS('border-bottom-style', 'solid')
    await expect(mainTrackHeader).toHaveCSS('border-bottom-width', /^(?:0\.5|1)px$/)
    await expect(mainTrackHeader).toHaveCSS('border-top-left-radius', '8px')
    await expect(leadingTrack).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)')
    const backButton = header.getByRole('button', {
      name: locale === 'zhCN'
        ? '后退'
        : 'Back',
      exact: true,
    })
    const forwardButton = header.getByRole('button', {
      name: locale === 'zhCN'
        ? '前进'
        : 'Forward',
      exact: true,
    })
    const toggleBounds = (await toggle.boundingBox())!
    const expectTitleAlignment = async (sidebarVisible: boolean) => {
      const [mainBounds, headerBounds, leadingBounds, titleTrackBounds, paneBounds, headingBounds, forwardBounds] = await Promise.all([
        main.boundingBox(),
        header.boundingBox(),
        leadingTrack.boundingBox(),
        mainTrackHeader.boundingBox(),
        pane.boundingBox(),
        heading.boundingBox(),
        forwardButton.boundingBox(),
      ])
      expect(mainBounds!.y).toBe(0)
      expect(headerBounds!.y).toBe(0)
      expect(headerBounds!.x).toBe(mainBounds!.x)
      expect(headerBounds!.y + headerBounds!.height).toBeCloseTo(paneBounds!.y)
      if (sidebarVisible) {
        expect(leadingBounds!.width).toBeCloseTo(232)
        expect(titleTrackBounds!.x).toBeCloseTo(paneBounds!.x)
        expect(headingBounds!.x).toBeGreaterThan(paneBounds!.x)
      }
      else {
        const railBounds = (await page.getByRole('complementary').boundingBox())!
        expect(paneBounds!.x).toBeCloseTo(railBounds.x + railBounds.width)
        expect(titleTrackBounds!.x).toBeGreaterThanOrEqual(forwardBounds!.x + forwardBounds!.width)
        expect(titleTrackBounds!.x).toBeLessThan(railBounds.x + railBounds.width + 232)
      }
      expect(headingBounds!.x).toBeGreaterThanOrEqual(forwardBounds!.x + forwardBounds!.width)
      const titleCenterY = headingBounds!.y + headingBounds!.height / 2
      const toggleCenterY = toggleBounds.y + toggleBounds.height / 2
      expect(Math.abs(titleCenterY - toggleCenterY)).toBeLessThan(1)
    }
    await expect(backButton).toBeVisible()
    await expect(forwardButton).toBeVisible()
    await expect(heading).toHaveText('Inspect index usage')
    await expectTitleAlignment(true)
    for (const [width, height] of [
      [1600, 1000],
      [1280, 800],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width, height })
      await expect(aside).toHaveCSS('width', '232px')
      await expect(aiButton).toBeInViewport()
      await expect(composer).toBeInViewport()
      await expect(heading).toBeInViewport()
      await page.screenshot({
        path: testInfo.outputPath(`data-studio-${locale}-${width}.png`),
        animations: 'disabled',
      })
    }
    await toggle.focus()
    await toggle.press('Enter')
    await expect(toggle).toBeFocused()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(aside).toHaveCSS('width', '0px')
    await expect(aside).toHaveAttribute('inert', '')
    await expect(page.getByRole('complementary')).toHaveCSS('border-right-style', 'solid')
    await expect(page.getByRole('complementary')).toHaveCSS('border-right-width', /^(?:0\.5|1)px$/)
    await expect(page.getByRole('complementary')).not.toHaveCSS('border-right-color', 'rgba(0, 0, 0, 0)')
    await expect(main).toHaveCSS('background-color', paneBg)
    await expect(main).toHaveCSS('border-top-left-radius', '8px')
    await expect(main).toHaveCSS('border-bottom-left-radius', '8px')
    await expect(leadingTrack).toHaveCSS('border-bottom-style', 'solid')
    await expect(leadingTrack).toHaveCSS('border-bottom-width', /^(?:0\.5|1)px$/)
    await expect(leadingTrack).not.toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)')
    await expect(mainTrackHeader).toHaveCSS('border-left-width', '0px')
    await expect(mainTrackHeader).toHaveCSS('border-bottom-style', 'solid')
    await expect(mainTrackHeader).toHaveCSS('border-bottom-width', /^(?:0\.5|1)px$/)
    await expect(mainTrackHeader).toHaveCSS('border-top-left-radius', '0px')
    await expect(pane).toHaveCSS('border-left-width', '0px')
    await expect(pane).toHaveCSS('border-top-width', '0px')
    await expect(pane).toHaveCSS('border-bottom-left-radius', '0px')
    await expectTitleAlignment(false)
    expect(await toggle.boundingBox()).toEqual(toggleBounds)
    await expect(composer).toBeInViewport()
    await page.screenshot({
      path: testInfo.outputPath(`data-studio-${locale}-collapsed.png`),
      animations: 'disabled',
    })
    await toggle.click()
    await expect(aside).toHaveCSS('width', '232px')
    await expectTitleAlignment(true)
  })
})

test('eases the conversation sidebar through intermediate widths and respects reduced motion', async ({ page, tauri }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await setupConversations(page, tauri)
  await page.goto('/data-studio')
  const sidebar = page.locator('#data-studio-conversations')
  const toggle = page.locator('button[aria-controls="data-studio-conversations"]')
  await expect(sidebar).toHaveCSS('width', '232px')

  const midpoint = await toggle.evaluate(async (button) => {
    const history = document.getElementById('data-studio-conversations')!
    const workspace = history.parentElement!
    const bar = document.querySelector<HTMLElement>('header[role="banner"]')!
    const leading = bar.querySelector<HTMLElement>('.app-main-bar-leading')!
    button.click()
    await new Promise(requestAnimationFrame)

    const transition = workspace.getAnimations().find(animation =>
      animation instanceof CSSTransition && animation.transitionProperty === 'grid-template-columns',
    )
    const barTransition = bar.getAnimations().find(animation =>
      animation instanceof CSSTransition && animation.transitionProperty === 'grid-template-columns',
    )
    if (!transition)
      throw new Error('Expected a transition on the conversation sidebar track')
    if (!barTransition)
      throw new Error('Expected a transition on the Data Studio title-bar track')

    const duration = Number(transition.effect!.getTiming().duration)
    const barDuration = Number(barTransition.effect!.getTiming().duration)
    transition.pause()
    barTransition.pause()
    transition.currentTime = duration / 2
    barTransition.currentTime = barDuration / 2
    const width = history.getBoundingClientRect().width
    const leadingWidth = leading.getBoundingClientRect().width
    transition.finish()
    barTransition.finish()
    return {
      width,
      leadingWidth,
      duration,
      barDuration,
    }
  })

  expect(midpoint.width).toBeGreaterThan(0)
  expect(midpoint.width).toBeLessThan(232)
  expect(midpoint.leadingWidth).toBeGreaterThan(100)
  expect(midpoint.leadingWidth).toBeLessThan(232)
  expect(midpoint.barDuration).toBe(midpoint.duration)
  await expect(sidebar).toHaveCSS('width', '0px')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await toggle.press('Enter')
  expect((await sidebar.boundingBox())?.width).toBe(232)
  expect((await page.locator('.app-main-bar-leading').boundingBox())?.width).toBe(232)
  await expect(toggle).toBeFocused()
})

test('disables the outgoing permissions menu when switching conversations', async ({ page, tauri }) => {
  const { rows } = await setupConversations(page, tauri)
  const source = {
    sourceId: 'example',
    alias: 'Example source',
    kind: 'database',
    databaseType: 'SQLITE',
  }
  const sources = JSON.stringify([source])
  rows.forEach(row => rows.set(row.id, { ...row, sources }))
  const updates: Record<string, unknown>[] = []
  tauri.handle('update_session_meta', (args) => {
    updates.push(args)
  })

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/data-studio')
  const sidebar = page.getByRole('complementary', { name: 'Conversations' })
  const trigger = page.locator('.permission-trigger')
  await sidebar.getByRole('button', { name: /^Investigate query timeouts/ }).click()
  await trigger.click()
  await expect(page.getByRole('button', { name: 'Auto', exact: true })).toBeVisible()

  const outgoingOption = await sidebar.getByRole('button', { name: /^Review schema changes/ }).evaluate(async (row) => {
    const option = document.querySelector<HTMLButtonElement>('.permission-menu-item:last-child')!
    row.click()
    await Promise.resolve()

    option.focus()
    const { x, y, width, height } = option.getBoundingClientRect()
    return {
      focusable: document.activeElement === option,
      clickable: option.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
    }
  })

  expect(outgoingOption).toEqual({ focusable: false, clickable: false })
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('heading', { name: 'Review schema changes', exact: true })).toBeVisible()
  expect(updates).toEqual([])

  await trigger.press('Enter')
  await page.getByRole('button', { name: 'Auto', exact: true }).press('Enter')
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveText('Auto')
  await expect.poll(() => updates).toEqual([
    { sessionId: 'pinned', permissionsMode: 'Auto' },
  ])
})

test('navigates conversations back and forward and searches the sidebar', async ({ page, tauri }, testInfo) => {
  await setupConversations(page, tauri)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/data-studio')

  const header = page.getByRole('banner')
  const sidebar = page.getByRole('complementary', { name: 'Conversations' })
  const back = header.getByRole('button', { name: 'Back', exact: true })
  const forward = header.getByRole('button', { name: 'Forward', exact: true })
  const heading = header.getByRole('heading')
  const toggle = header.locator('[aria-controls="data-studio-conversations"]')

  await expect(heading).toHaveText('Investigate query timeouts')
  await expect(back).toBeDisabled()
  await expect(forward).toBeDisabled()
  await expect(toggle).toHaveCSS('cursor', 'pointer')
  await expect(back).toHaveCSS('cursor', 'not-allowed')
  await expect(forward).toHaveCSS('cursor', 'not-allowed')

  // Disabled Back button still reveals tooltip with platform-aware shortcut on hover.
  await back.hover()
  const isMac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  await expect(page.getByRole('tooltip', {
    name: isMac ? 'Back (⌘[)' : 'Back (Alt+←)',
  })).toBeVisible()
  await forward.hover()
  await expect(page.getByRole('tooltip', {
    name: isMac ? 'Forward (⌘])' : 'Forward (Alt+→)',
  })).toBeVisible()

  // Build visit stack: recent -> legacy -> pinned -> New Chat ('')
  await sidebar.getByRole('button', { name: /^Inspect index usage/ }).click()
  await expect(heading).toHaveText('Inspect index usage')
  await sidebar.getByRole('button', { name: /^Review schema changes/ }).click()
  await expect(heading).toHaveText('Review schema changes')
  await sidebar.getByRole('button', { name: 'New Chat', exact: true }).click()
  await expect(heading).toHaveText('New Chat')

  await expect(back).toBeEnabled()
  await expect(forward).toBeDisabled()

  // Step backward through the full stack.
  await back.click()
  await expect(heading).toHaveText('Review schema changes')
  await expect(forward).toBeEnabled()
  await back.click()
  await expect(heading).toHaveText('Inspect index usage')
  await back.click()
  await expect(heading).toHaveText('Investigate query timeouts')
  await expect(back).toBeDisabled()
  await expect(forward).toBeEnabled()

  // Keyboard shortcuts navigate forward and back.
  await page.keyboard.press(isMac ? 'Meta+]' : 'Alt+ArrowRight')
  await expect(heading).toHaveText('Inspect index usage')
  await page.keyboard.press(isMac ? 'Meta+[' : 'Alt+ArrowLeft')
  await expect(heading).toHaveText('Investigate query timeouts')

  // Forward still works when the sidebar is collapsed.
  await toggle.click()
  await expect(sidebar).toHaveCount(0)
  await forward.click()
  await expect(heading).toHaveText('Inspect index usage')
  await toggle.click()
  await expect(sidebar).toBeVisible()

  // Branching from the middle clears forward history.
  await sidebar.getByRole('button', { name: /^Review schema changes/ }).click()
  await expect(heading).toHaveText('Review schema changes')
  await expect(forward).toBeDisabled()

  // History survives route switch away from and back to Data Studio.
  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await expect(page).toHaveURL('/connections')
  await page.getByRole('button', { name: 'Data Studio', exact: true }).click()
  await expect(heading).toHaveText('Review schema changes')
  await expect(back).toBeEnabled()
  await back.click()
  await expect(heading).toHaveText('Inspect index usage')

  // Deleting a visited conversation prunes it from back/forward history.
  await forward.click()
  await expect(heading).toHaveText('Review schema changes')
  await sidebar.getByRole('button', { name: 'Conversation actions (Inspect index usage)' }).click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: /^Delete/ }).click()
  await back.click()
  await expect(heading).toHaveText('Investigate query timeouts')
  await expect(back).toBeDisabled()

  // Search toggle lives in the top leading bar alongside toggle and back/forward icons.
  const searchToggle = header.getByRole('button', { name: 'Search conversations', exact: true })
  await expect(searchToggle).toHaveCSS('cursor', 'pointer')
  await expect(sidebar.getByRole('button', { name: 'Search conversations', exact: true })).toHaveCount(0)
  const searchCollapse = sidebar.locator('.session-search-collapse')
  await expect(searchCollapse).toHaveAttribute('aria-hidden', 'true')
  await expect(searchCollapse).toHaveAttribute('inert', '')

  // Search open animates via grid-template-rows and reverses cleanly under reduced motion.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const searchMidpoint = await searchToggle.evaluate(async (button) => {
    const collapse = document.querySelector<HTMLElement>('#data-studio-conversations .session-search-collapse')!
    button.click()
    await new Promise(requestAnimationFrame)
    const transition = collapse.getAnimations().find(animation =>
      animation instanceof CSSTransition && animation.transitionProperty === 'grid-template-rows',
    )
    if (!transition)
      throw new Error('Expected a grid-template-rows transition when opening conversation search')
    const duration = Number(transition.effect!.getTiming().duration)
    transition.pause()
    transition.currentTime = duration / 2
    const height = collapse.getBoundingClientRect().height
    transition.finish()
    return { duration, height }
  })
  expect(searchMidpoint.duration).toBe(220)
  expect(searchMidpoint.height).toBeGreaterThan(0)
  expect(searchMidpoint.height).toBeLessThan(40)

  const searchBox = sidebar.getByRole('searchbox', { name: 'Search conversations' })
  await expect(searchBox).toBeFocused()
  await expect(searchBox).toHaveCSS('border-top-width', /^(?:0\.5|1)px$/)

  await searchBox.fill('schema')
  await expect(sidebar.getByRole('button', { name: /^Review schema changes/ })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: /^Investigate query timeouts/ })).toHaveCount(0)

  // Searching auto-expands matching Archived sessions.
  await searchBox.fill('January')
  await expect(sidebar.getByRole('button', { name: /^January cleanup/ })).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('data-studio-search-light.png'),
    animations: 'disabled',
  })

  // Unmatched search shows empty status message.
  await searchBox.fill('nonexistent-query-xyz')
  await expect(sidebar.getByRole('status')).toHaveText('No conversations match your search.')

  // Clear button resets query and keeps input focused.
  await sidebar.getByRole('button', { name: 'Clear search', exact: true }).click()
  await expect(searchBox).toHaveValue('')
  await expect(searchBox).toBeFocused()
  await expect(sidebar.getByRole('button', { name: /^Investigate query timeouts/ })).toBeVisible()

  // First Escape clears text, second Escape closes search and restores focus to header toggle.
  await searchBox.fill('timeouts')
  await searchBox.press('Escape')
  await expect(searchBox).toHaveValue('')
  await searchBox.press('Escape')
  await expect(searchBox).toHaveCount(0)
  await expect(searchCollapse).toHaveAttribute('aria-hidden', 'true')
  await expect(searchToggle).toBeFocused()

  // Clicking search while the sidebar is collapsed expands the sidebar and focuses the box.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await toggle.click()
  await expect(sidebar).toHaveCount(0)
  await searchToggle.click()
  await expect(sidebar).toBeVisible()
  await expect(searchBox).toBeFocused()
  await searchToggle.click()
  await expect(searchBox).toHaveCount(0)
})

;(['enUS', 'zhCN'] as const).forEach((locale) => {
  test(`centers wide-screen chat history and navigates turns via quick view in ${locale}`, async ({ page, tauri }, testInfo) => {
    const { rows } = await setupConversations(page, tauri, locale, locale === 'zhCN'
      ? 'dark'
      : 'light')
    const baseTime = rows.get('recent')!.created_at
    const longParagraph = 'This index scan takes 140ms on the orders table because created_at is unindexed and forces a full sequential scan across 1.2M rows. Adding a composite index on (region_id, created_at DESC) lowers latency under 4ms.'
    const multiTurnMessages = [
      {
        id: 'turn-1-user',
        session_id: 'recent',
        role: 'user',
        content: 'Inspect slow queries on orders',
        created_at: baseTime - 600_000,
      },
      {
        id: 'turn-1-assistant',
        session_id: 'recent',
        role: 'assistant',
        content: `${longParagraph}\n\n${longParagraph}`,
        created_at: baseTime - 590_000,
      },
      {
        id: 'turn-2-user',
        session_id: 'recent',
        role: 'user',
        content: 'Create an issue to record the UI test gap for autocomplete',
        created_at: baseTime - 400_000,
      },
      {
        id: 'turn-2-assistant',
        session_id: 'recent',
        role: 'assistant',
        content: [
          'Created DocKit #558 — Add browser UI smoke tests.',
          '',
          '| Engine | Count | Coverage |',
          '|--------|-------|----------|',
          '| Elasticsearch | 22 | SearchDSL + SQL |',
          '| DynamoDB | 7 | PartiQL autocomplete |',
          '',
          'It proposes a shared Playwright suite in CI, starting with PartiQL autocomplete through the real app and expanding to query grids and Data Studio flows.',
        ].join('\n'),
        created_at: baseTime - 390_000,
      },
      {
        id: 'turn-3-user',
        session_id: 'recent',
        role: 'user',
        content: 'Compare index selectivity across regions',
        created_at: baseTime - 200_000,
      },
      {
        id: 'turn-3-assistant',
        session_id: 'recent',
        role: 'assistant',
        content: `${longParagraph}\n\n${longParagraph}`,
        created_at: baseTime - 190_000,
      },
      {
        id: 'turn-4-user',
        session_id: 'recent',
        role: 'user',
        content: 'Summarize the migration plan',
        created_at: baseTime - 60_000,
      },
      {
        id: 'turn-4-assistant',
        session_id: 'recent',
        role: 'assistant',
        content: [
          'Run this migration to add the composite index on `orders`:',
          '',
          '```sql',
          'CREATE INDEX CONCURRENTLY idx_orders_region_created',
          '  ON orders (region_id, created_at DESC);',
          '```',
          '',
          longParagraph,
        ].join('\n'),
        created_at: baseTime - 50_000,
      },
    ]
    tauri.handle('load_session_messages', ({ sessionId }) => sessionId === 'recent'
      ? multiTurnMessages
      : [])

    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.goto('/data-studio')

    const stage = page.locator('.chat-messages-stage')
    const threadColumn = page.locator('.chat-thread-messages')
    const composerColumn = page.locator('.chat-input-area .chat-thread-column')
    await expect(threadColumn).toBeVisible()
    await expect(page.locator('.assistant-content').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const codeBlockContent = page.locator('.markdown-body pre > code.code-block-content').first()
    await expect(codeBlockContent).toBeVisible()
    await expect(codeBlockContent).toHaveCSS('padding', '14px 16px')

    const stageBox = (await stage.boundingBox())!
    const threadBox = (await threadColumn.boundingBox())!
    const composerBox = (await composerColumn.boundingBox())!
    expect(threadBox.width).toBeLessThanOrEqual(780.5)
    expect(Math.abs(threadBox.width - composerBox.width)).toBeLessThanOrEqual(2)
    const leftGap = threadBox.x - stageBox.x
    const rightGap = (stageBox.x + stageBox.width) - (threadBox.x + threadBox.width)
    expect(leftGap).toBeGreaterThan(150)
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(16)

    const minimapNav = page.getByRole('navigation', {
      name: locale === 'zhCN'
        ? '对话快速导航'
        : 'Conversation quick view',
    })
    await expect(minimapNav).toBeVisible()
    const ticks = minimapNav.getByRole('button')
    await expect(ticks).toHaveCount(4)

    await ticks.nth(1).hover()
    await expect(ticks.nth(1).locator('.minimap-tick-bar')).toHaveCSS('width', '24px')
    await expect(ticks.nth(0).locator('.minimap-tick-bar')).toHaveCSS('width', '17px')
    const preview = page.locator('.minimap-popover')
    await expect(preview).toBeVisible()
    await expect(preview).toContainText('Create an issue to record the UI test gap')
    await expect(preview).toContainText('Created DocKit #558')
    await expect(preview).not.toContainText('|---')
    await expect(preview).not.toContainText('| Engine |')
    const previewBox = (await preview.boundingBox())!
    expect(previewBox.height).toBeLessThanOrEqual(120)

    await page.screenshot({
      path: testInfo.outputPath(`data-studio-quick-view-${locale}-1600.png`),
      animations: 'disabled',
    })

    const bookmarkBtn = preview.getByRole('button', {
      name: locale === 'zhCN'
        ? '收藏此消息'
        : 'Bookmark message',
    })
    await bookmarkBtn.click()
    await expect(preview.getByRole('button', {
      name: locale === 'zhCN'
        ? '取消收藏'
        : 'Remove bookmark',
    })).toHaveAttribute('aria-pressed', 'true')

    await ticks.nth(0).focus()
    await page.keyboard.press('Enter')
    await expect(ticks.nth(0)).toHaveAttribute('aria-current', 'location')
    await expect(page.locator('[data-turn-id="turn-1-user"]')).toBeInViewport()

    await page.setViewportSize({ width: 1280, height: 800 })
    await ticks.nth(1).hover()
    await expect(preview).toBeVisible()
    await page.screenshot({
      path: testInfo.outputPath(`data-studio-quick-view-${locale}-1280.png`),
      animations: 'disabled',
    })
  })
})
