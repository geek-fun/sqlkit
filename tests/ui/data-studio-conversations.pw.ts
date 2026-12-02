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
  await expect(page.locator('header').first().getByRole('heading', { name: 'New Chat', exact: true })).toBeVisible()
})

test('runs the conversation lifecycle through Data Studio', async ({ page, tauri }) => {
  const { deletes, purges, failDelete } = await setupConversations(page, tauri)
  await page.goto('/data-studio')
  const header = page.locator('header').first()
  const sidebar = page.getByRole('complementary', { name: 'Conversations' })
  await expect(sidebar.getByRole('button', { name: 'New Chat', exact: true })).toBeVisible()
  await expect(header.getByRole('heading', { name: 'Investigate query timeouts' })).toBeVisible()
  await expect.poll(() => purges).toContain(30)

  const legacy = sidebar.getByRole('button', { name: /^Inspect index usage/ })
  const time = legacy.locator('time')
  const oldTimestamp = await time.getAttribute('title')
  await legacy.click()
  await expect(header.getByRole('heading', { name: 'Inspect index usage' })).toBeVisible()
  await expect(time).toHaveAttribute('title', oldTimestamp!)
  await expect(sidebar.getByRole('list', { name: 'Recent' }).locator('li').first()).toContainText('Investigate query timeouts')

  await sidebar.getByRole('button', { name: 'Conversation actions (Inspect index usage)' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const rename = sidebar.getByRole('textbox', { name: 'Rename' })
  await expect(rename).toBeFocused()
  await rename.fill('Discard this draft')
  await rename.press('Escape')
  await expect(header.getByRole('heading', { name: 'Inspect index usage' })).toBeVisible()
  await sidebar.getByRole('button', { name: 'Conversation actions (Inspect index usage)' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await rename.fill('Audit indexes')
  await rename.press('Enter')
  await expect(header.getByRole('heading', { name: 'Audit indexes' })).toBeVisible()

  await sidebar.getByRole('button', { name: 'Conversation actions (Audit indexes)' }).click()
  await page.getByRole('menuitem', { name: 'Pin', exact: true }).click()
  await expect(sidebar.getByRole('list', { name: 'Pinned' })).toContainText('Audit indexes')
  await sidebar.getByRole('button', { name: 'Conversation actions (Audit indexes)' }).click()
  await page.getByRole('menuitem', { name: 'Archive', exact: true }).click()
  await expect(header.getByRole('heading', { name: 'Investigate query timeouts' })).toBeVisible()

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
  await expect(header.getByRole('heading', { name: 'New Chat', exact: true })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Hide sidebar' })).toBeVisible()
})

test('opens archived history in the AI Assistant and saves retention through its settings link', async ({ page, tauri }) => {
  const { getSettings } = await setupConversations(page, tauri)
  await page.goto('/connections')
  await page.getByRole('button', { name: 'AI Assistant', exact: true }).click()
  const assistant = page.locator('.ai-assistant-resizable')
  await assistant.getByTitle('History', { exact: true }).click()
  const drawer = assistant.locator('.ai-assistant-history-overlay')
  await drawer.getByRole('button', { name: /^Archived/ }).click()
  await drawer.getByRole('button', { name: /^January cleanup/ }).click()
  await expect(drawer).toBeHidden()
  await expect(assistant.getByText('This conversation is archived')).toBeVisible()
  await expect(assistant.locator('textarea')).toBeDisabled()
  await assistant.getByTitle('History', { exact: true }).click()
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

;(['enUS', 'zhCN'] as const).forEach((locale) => {
  test(`fits the Data Studio layout in ${locale}`, async ({ page, tauri }, testInfo) => {
    await setupConversations(page, tauri, locale, locale === 'zhCN'
      ? 'dark'
      : 'light')
    await page.goto('/data-studio')
    const header = page.locator('header').first()
    const toggle = header.locator('[aria-controls="data-studio-conversations"]')
    const aside = page.locator('#data-studio-conversations')
    const composer = page.locator('textarea.chat-textarea')
    const aiButton = header.getByRole('button', {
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
    for (const [width, height] of [
      [1600, 1000],
      [1280, 800],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width, height })
      await expect(aside).toHaveCSS('width', '260px')
      await expect(aiButton).toBeInViewport()
      await expect(composer).toBeInViewport()
      await expect(header.getByRole('heading')).toBeInViewport()
      await page.screenshot({
        path: testInfo.outputPath(`data-studio-${locale}-${width}.png`),
        animations: 'disabled',
      })
    }
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(aside).toHaveCSS('width', '0px')
    await expect(composer).toBeInViewport()
  })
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
