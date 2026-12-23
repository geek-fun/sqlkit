import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { accountPage, openPlan, restoreMobile } from '@/mobile/account'
import { openLoginUrl, openRegisterUrl } from '@/utils/authService'

jest.mock('@/mobile/platform', () => ({ isMobile: true }))
jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))
jest.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: jest.fn(),
}))

afterEach(() => {
  accountPage.value = null
  jest.clearAllMocks()
})

it('uses in-app registration, login and subscription management on mobile', async () => {
  await openRegisterUrl()
  expect(accountPage.value).toBe('register')
  await openLoginUrl()
  expect(accountPage.value).toBe('login')
  const checkout = jest.fn()
  openPlan(checkout)
  expect(accountPage.value).toBe('manage')
  expect(checkout).not.toHaveBeenCalled()
  expect(openUrl).not.toHaveBeenCalled()
})

it('restores complete native references and never puts additional provider fields into the store', async () => {
  jest.mocked(invoke)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ accountId: 'owner' })
    .mockResolvedValueOnce({ handle: 'orphan' })
    .mockResolvedValueOnce({
      handle: 'local-ref',
      accountId: 'owner',
      email: 'user@example.com',
      extra: 'ignored',
    })
  expect(await restoreMobile()).toBeNull()
  expect(await restoreMobile()).toBeNull()
  expect(await restoreMobile()).toBeNull()
  expect(await restoreMobile()).toEqual({
    token: 'local-ref',
    userId: 'owner',
    email: 'user@example.com',
    username: 'user@example.com',
  })
  expect(invoke).toHaveBeenLastCalledWith('mobile_account', {
    request: { action: 'restore' },
  })
})
