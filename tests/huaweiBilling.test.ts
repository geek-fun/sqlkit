/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import { invoke } from '@tauri-apps/api/core'
import { createPinia, setActivePinia } from 'pinia'
import { useHuaweiBilling } from '@/mobile/huaweiBilling'
import { useAccountStore } from '@/store/accountStore'
import { useEntitlementStore } from '@/store/entitlementStore'

jest.mock('@/mobile/platform', () => ({ isOhos: true, isMobile: true }))
jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))

const call = jest.mocked(invoke)
const product = { sku: 'ultimate.month', price: '¥19.90', period: 'month' }
const setup = () => {
  const account = useAccountStore()
  account.setAuth('opaque', 'Test', 'test@example.com', 'first')
  account.setRefreshToken('handle')
  const plan = useEntitlementStore()
  const refresh = jest.spyOn(plan, 'refreshEntitlement').mockResolvedValue('ok')
  const billing = useHuaweiBilling()
  return { account, plan, billing, refresh }
}
beforeEach(() => {
  setActivePinia(createPinia())
  call.mockReset()
  jest.useFakeTimers()
})
afterEach(() => {
  useHuaweiBilling().$dispose()
  jest.useRealTimers()
})

it('rejects unlisted SKUs, double taps and signed-out requests', async () => {
  const { account, billing } = setup()
  await billing.run('buy', 'other')
  expect(call).not.toHaveBeenCalled()
  call.mockResolvedValueOnce({
    products: [product],
  }).mockResolvedValueOnce({ state: 'cancelled' })
  await billing.run('products')
  await Promise.all([
    billing.run('buy', product.sku),
    billing.run('buy', product.sku),
  ])
  expect(call).toHaveBeenCalledTimes(2)
  expect(call).toHaveBeenLastCalledWith('huawei_billing', {
    handle: 'handle',
    request: { action: 'buy', sku: product.sku },
  })
  expect(billing.message).toBe('cancelled')
  expect(billing.products).toEqual([])
  account.clearAuth()
  await billing.run('restore')
  expect(call).toHaveBeenCalledTimes(2)
  expect(billing.message).toBe('')
})

it('discards an order result when the account changes during payment', async () => {
  const { billing, refresh, account } = setup()
  call.mockResolvedValueOnce({ state: 'verified' })
  const restoring = billing.run('restore')
  account.setAuth('another', 'Other', 'other@example.com', 'second')
  await restoring
  expect(refresh).not.toHaveBeenCalled()
  expect(billing.pending).toBeUndefined()
  expect(billing.message).toBe('')
})

it.each([
  [true, false, 'active'],
  [false, false, 'pending'],
  [true, true, 'pending'],
] as const)('checks current online entitlement (active %s, cached %s)', async (ultimateActive, cached, expected) => {
  const { billing, plan, refresh } = setup()
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive, cached } as NonNullable<typeof plan.view>
  call.mockResolvedValueOnce({ state: 'verified' })
  await billing.run('restore')
  expect(refresh).toHaveBeenCalledWith(true)
  expect(billing.message).toBe(expected)
})

it('retries an uncertain transaction without opening another cashier', async () => {
  const { billing, plan, refresh } = setup()
  billing.products = [product]
  call.mockRejectedValueOnce('network').mockRejectedValueOnce('network').mockResolvedValueOnce({ state: 'empty' })
  await billing.run('buy', product.sku)
  expect(billing.message).toBe('pending')
  await jest.advanceTimersByTimeAsync(15000)
  expect(call).toHaveBeenCalledTimes(2)
  expect(call).toHaveBeenLastCalledWith('huawei_billing', {
    handle: 'handle',
    request: { action: 'resume' },
  })
  expect(billing.message).toBe('pending')
  expect(billing.failed).toBe(false)
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: false } as NonNullable<typeof plan.view>
  await jest.advanceTimersByTimeAsync(30000)
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(billing.message).toBe('active')
})
it.each([
  ['price', 'price'],
  ['4003', 'blocked'],
  ['5110', 'pending'],
  ['unknown', 'failed'],
])('exposes no receipt on %s', async (code, message) => {
  const { billing } = setup()
  call.mockRejectedValueOnce(code)
  await billing.run('restore')
  expect(billing.failed).toBe(message !== 'pending')
  expect(billing.message).toBe(message)
})

it('rechecks shared access if delivery has finished before a failed refresh is retried', async () => {
  const { billing, plan, refresh } = setup()
  call.mockResolvedValueOnce({ state: 'verified' }).mockResolvedValueOnce({ state: 'empty' })
  await billing.run('restore')
  expect(billing.message).toBe('pending')
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: false } as NonNullable<typeof plan.view>
  await jest.advanceTimersByTimeAsync(15000)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(billing.message).toBe('active')
  expect(billing.failed).toBe(false)
})

it('never counts a stale entitlement as an online purchase when plans are blocked', async () => {
  const { billing, plan } = setup()
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: true } as NonNullable<typeof plan.view>
  call.mockResolvedValueOnce({ products: [] })
  await billing.run('products')
  expect(billing.message).toBe('blocked')
})

it('does not accept a desktop entitlement handoff on a handheld', async () => {
  const { plan } = setup()
  await plan.seedFromHandoff({ ultimateExpiresAt: '2099-01-01' })
  expect(call).not.toHaveBeenCalled()
  expect(plan.view).toBeNull()
})

it('keeps offers on idle network failures and respects an active security operation', async () => {
  const { billing } = setup()
  billing.products = [product]
  call.mockRejectedValueOnce('network')
  await billing.run('resume')
  expect(billing.products).toEqual([product])
  expect(billing.message).toBe('')
  billing.accountBusy = true
  await billing.run('buy', product.sku)
  expect(call).toHaveBeenCalledTimes(1)
})

it('revokes rejected handheld credentials even if the secure store is locked', async () => {
  const { account, billing, plan } = setup()
  call.mockRejectedValueOnce('SESSION_REJECTED').mockRejectedValueOnce('account_storage').mockResolvedValueOnce(null)
  await billing.run('resume')
  expect(account.isLoggedIn).toBe(false)
  expect(plan.sessionRemovalFailed).toBe(true)
  expect(plan.sessionLostNotice).toBeGreaterThan(0)
})
it.each(['inactive', 'empty'] as const)('does not describe %s purchases as active during a trial', async (state) => {
  const { billing, plan } = setup()
  plan.view = { ultimateActive: true, cloudExpiresAt: null, cached: false } as NonNullable<typeof plan.view>
  call.mockResolvedValueOnce({ state })
  await billing.run('restore')
  expect(billing.message).toBe(state)
})
it('does not let an older login refresh replace a newer purchase refresh', async () => {
  const { plan, refresh } = setup()
  refresh.mockRestore()
  let finish!: (value: unknown) => void
  call.mockImplementationOnce(() => new Promise((resolve) => {
    finish = resolve
  })).mockResolvedValueOnce({ ultimateActive: true })
  const login = plan.refreshEntitlement()
  await plan.refreshEntitlement(true)
  finish({ ultimateActive: false })
  await login
  expect(plan.view?.ultimateActive).toBe(true)
})

it('refreshes stale entitlements on foreground resume even when Huawei reports no unfinished orders', async () => {
  const { billing, plan, refresh } = setup()
  plan.view = {
    ultimateActive: true,
    cloudActive: true,
    cloudExpiresAt: '2020-01-01T00:00:00.000Z',
    ultimateExpiresAt: '2020-01-01T00:00:00.000Z',
    versionLockHorizon: null,
    versionLocked: false,
    localUltimate: true,
    cancelScheduledAt: null,
    appReleaseDate: '2026-09-12',
    cached: false,
    fetchedAtMs: Date.now() - 10 * 60_000,
    sessionPhase: 'signed-in',
    lastError: null,
  }
  call.mockResolvedValue({ state: 'empty' })
  await billing.run('resume')
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(refresh).toHaveBeenCalledWith(true)
  expect(billing.message).toBe('')
  // Throttled within 60 seconds to avoid focus bursts.
  await billing.run('resume')
  expect(refresh).toHaveBeenCalledTimes(1)
  await jest.advanceTimersByTimeAsync(60_000)
  await billing.run('resume')
  expect(refresh).toHaveBeenCalledTimes(2)
})
