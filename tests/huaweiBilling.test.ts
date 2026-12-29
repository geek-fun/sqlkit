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
  plan.view = { ultimateActive, cached } as NonNullable<typeof plan.view>
  call.mockResolvedValueOnce({ state: 'verified' })
  await billing.run('restore')
  expect(refresh).toHaveBeenCalledWith(true)
  expect(billing.message).toBe(expected)
})

it('retries an uncertain transaction without opening another cashier', async () => {
  const { billing } = setup()
  billing.products = [product]
  call.mockRejectedValueOnce('network').mockResolvedValueOnce({ state: 'empty' })
  await billing.run('buy', product.sku)
  expect(billing.message).toBe('pending')
  await jest.advanceTimersByTimeAsync(15000)
  expect(call).toHaveBeenCalledTimes(2)
  expect(call).toHaveBeenLastCalledWith('huawei_billing', {
    handle: 'handle',
    request: { action: 'resume' },
  })
  expect(billing.message).toBe('pending')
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
  expect(billing.failed).toBe(true)
  expect(billing.message).toBe(message)
})

it('rechecks shared access if delivery has finished before a failed refresh is retried', async () => {
  const { billing, plan, refresh } = setup()
  call.mockResolvedValueOnce({ state: 'verified' }).mockResolvedValueOnce({ state: 'empty' })
  await billing.run('restore')
  expect(billing.message).toBe('pending')
  plan.view = { ultimateActive: true, cached: false } as NonNullable<typeof plan.view>
  await jest.advanceTimersByTimeAsync(15000)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(billing.message).toBe('active')
  expect(billing.failed).toBe(false)
})

it('never counts a stale entitlement as an online purchase when plans are blocked', async () => {
  const { billing, plan } = setup()
  plan.view = { ultimateActive: true, cached: true } as NonNullable<typeof plan.view>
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
