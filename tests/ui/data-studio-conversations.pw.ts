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
