import type { Cache } from '@/sync/cache'
import { invoke } from '@tauri-apps/api/core'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/store/accountStore'
import { useTabStore } from '@/store/tabStore'
import { recoveryCode } from '@/sync/crypto'
import { useSyncSession } from '@/sync/session'

const mockCache = new Map<string, Cache>()
jest.mock('@/sync/cache', () => ({
  storage: (id: string) => ({
    read: async () => mockCache.get(id),
    write: async (data: Cache) => mockCache.set(id, structuredClone(data)),
  }),
}))
jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))
jest.mock('@/datasources', () => ({
  storeApi: {
    get: jest.fn(),
    set: jest.fn(),
  },
}))
const ipc = jest.mocked(invoke)
const events = new EventTarget()
beforeEach(() => {
  jest.useFakeTimers()
  setActivePinia(createPinia())
  Object.assign(globalThis, {
    document: new EventTarget(),
    window: {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
    },
  })
  mockCache.clear()
  const account = useAccountStore()
  account.setAuth('access', 'one', 'one@example.com', 'one')
  account.setRefreshToken('lease')
  ipc.mockReset()
  ipc.mockImplementation(async (_command, args) => {
    const { action } = (args as { payload: { action: string } }).payload
    if (action === 'pull') {
      return {
        records: [],
        cursor: 0,
        more: false,
        reset: false,
      }
    }
    if (action === 'create')
      return {}
    if (action === 'status') {
      return {
        space: mockCache.get('one'),
        cloudExpiresAt: 'active',
      }
    }
    throw new Error('unexpected action')
  })
})
afterEach(() => {
  useSyncSession().$dispose()
  Reflect.deleteProperty(globalThis, 'document')
  Reflect.deleteProperty(globalThis, 'window')
  jest.useRealTimers()
})

it('drops late responses from the previous account even on a fresh sign-in with the same ID', async () => {
  const session = useSyncSession()
  let finish!: (status: unknown) => void
  let sent!: () => void
  const ready = new Promise<void>((resolve) => {
    sent = resolve
  })
  ipc.mockImplementationOnce(() => new Promise((resolve) => {
    finish = resolve
    sent()
  }))
  const checking = session.inspect()
  await ready
  useAccountStore().setAuth('other-token', 'one', 'one@example.com', 'one')
  finish({ cloudExpiresAt: 'previous' })
  await checking
  expect(session.status).toBeUndefined()
  expect(session.busy).toBe(false)
})

it('encrypts an unsaved change on account switch and restores it only for its owner', async () => {
  const session = useSyncSession()
  const account = useAccountStore()
  const tabs = useTabStore()
  const code = recoveryCode()
  await session.unlock(code, true)
  expect(session.error).toBe('')
  expect(session.view).toBeDefined()
  const original = tabs.createTab('local')
  tabs.openSyncedQuery('local', 'SELECT 1', 'one')
  tabs.updateTabContent(tabs.activeTabId!, 'SELECT 12345')
  account.setAuth('new', 'two', 'two@example.com', 'two')
  expect(session.view).toBeUndefined()
  expect(tabs.tabs.map(tab => tab.id)).toEqual([original.id])
  expect(mockCache.get('two')).toBeUndefined()
  account.setAuth('access', 'one', 'one@example.com', 'one')
  account.setRefreshToken('new-lease')
  await session.unlock(code, false)
  expect(session.view?.edits).toEqual([
    {
      id: expect.any(String),
      text: 'SELECT 12345',
    },
  ])
  expect(JSON.stringify(mockCache.get('one'))).not.toContain('SELECT 12345')
  expect(JSON.stringify(ipc.mock.calls)).not.toContain('SELECT 12345')
  expect(JSON.stringify(ipc.mock.calls)).not.toContain(code)
})

it('restarts the idle timer on touch and closes only protected tabs when it expires', async () => {
  const session = useSyncSession()
  await session.unlock(recoveryCode(), true)
  useTabStore().openSyncedQuery('local', 'SELECT 1', 'one')
  jest.advanceTimersByTime(299999)
  events.dispatchEvent(new Event('pointerdown'))
  jest.advanceTimersByTime(299999)
  expect(session.view).toBeDefined()
  jest.advanceTimersByTime(1)
  expect(session.view).toBeUndefined()
  expect(useTabStore().tabs).toHaveLength(0)
})
