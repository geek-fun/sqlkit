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
  jest.restoreAllMocks()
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

it('blocks stale offers when a shared subscription arrives from another app', async () => {
  const { billing, plan } = setup()
  billing.products = [product]
  plan.view = {
    cloudExpiresAt: '2099-01-01',
    ultimateActive: true,
    cached: false,
  } as NonNullable<typeof plan.view>
  await billing.run('buy', product.sku)
  await billing.run('products')
  expect(billing.hasSubscription).toBe(true)
  expect(billing.products).toEqual([])
  expect(billing.message).toBe('active')
  expect(call).not.toHaveBeenCalled()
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

it('cancels scheduled recovery when restoring a purchase after a network interruption', async () => {
  const { billing, plan, refresh } = setup()
  billing.products = [product]
  call.mockRejectedValueOnce('network').mockResolvedValueOnce({ state: 'verified' })
  await billing.run('buy', product.sku)
  expect(billing.message).toBe('pending')
  expect(billing.products).toEqual([])
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: false } as NonNullable<typeof plan.view>
  await billing.run('restore')
  await jest.advanceTimersByTimeAsync(90_000)
  expect(call).toHaveBeenCalledTimes(2)
  expect(call).toHaveBeenLastCalledWith('huawei_billing', {
    handle: 'handle',
    request: { action: 'restore' },
  })
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(billing.message).toBe('active')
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

it('checks the renewal on native foreground even when ArkWeb never changed visibility', async () => {
  const { plan, billing, refresh } = setup()
  call.mockResolvedValue({ state: 'empty' })
  billing.listen()
  await jest.advanceTimersByTimeAsync(0)
  plan.view = { cloudExpiresAt: '2098-01-01', ultimateActive: true, cached: false } as NonNullable<typeof plan.view>
  refresh.mockImplementationOnce(async () => {
    plan.view = { ...plan.view!, cloudExpiresAt: '2099-01-01' }
    return 'ok'
  })
  window.dispatchEvent(new Event('sqlkit-foreground'))
  window.dispatchEvent(new Event('focus'))
  await jest.advanceTimersByTimeAsync(0)
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(plan.view.cloudExpiresAt).toBe('2099-01-01')
  expect(call).toHaveBeenCalledTimes(2)
  billing.$dispose()
  window.dispatchEvent(new Event('sqlkit-foreground'))
  expect(call).toHaveBeenCalledTimes(2)
})

it('rechecks retained access on native resume even if ArkWeb reports offline', async () => {
  const { plan, billing, refresh } = setup()
  jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  plan.view = { versionLocked: true, localUltimate: true } as NonNullable<typeof plan.view>
  call.mockResolvedValue({ state: 'empty' })
  billing.listen()
  window.dispatchEvent(new Event('sqlkit-foreground'))
  await jest.advanceTimersByTimeAsync(0)
  expect(refresh).toHaveBeenCalledWith(true)
  expect(call).toHaveBeenCalledTimes(1)
})

it('checks previously paid access even if the native unfinished-order query fails', async () => {
  const { plan, billing, refresh } = setup()
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: true } as NonNullable<typeof plan.view>
  call.mockRejectedValueOnce('unavailable')
  await billing.run('resume')
  expect(refresh).toHaveBeenCalledWith(true)
  expect(billing.message).toBe('')
})

it('refreshes a previous subscription after a store refund even without unfinished orders', async () => {
  const { plan, billing, refresh } = setup()
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: false } as NonNullable<typeof plan.view>
  billing.message = 'active'
  refresh.mockImplementationOnce(async () => {
    plan.view = { cloudExpiresAt: null, ultimateActive: false, cached: false } as NonNullable<typeof plan.view>
    return 'ok'
  })
  call.mockResolvedValueOnce({ state: 'empty' })
  await billing.run('resume')
  expect(refresh).toHaveBeenCalledWith(true)
  expect(billing.hasSubscription).toBe(false)
  expect(billing.message).toBe('')
  expect(call).toHaveBeenCalledTimes(1)
})

it('leaves offers alone on foreground checks without a prior subscription', async () => {
  const { billing, refresh } = setup()
  billing.products = [product]
  call.mockResolvedValueOnce({ state: 'empty' })
  await billing.run('resume')
  expect(billing.products).toEqual([product])
  expect(refresh).not.toHaveBeenCalled()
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

describe('harmonyOS PC checkout', () => {
  beforeEach(() => {
    jest.replaceProperty(jest.requireMock('@/mobile/platform'), 'isMobile', false)
  })

  it('keeps billing attached to the owner during desktop lease rotation', async () => {
    const { account, billing, plan, refresh } = setup()
    billing.products = [product]
    call.mockImplementationOnce(async () => {
      account.applySessionRefresh('handle', 'new-access', 'next-lease')
      return { state: 'verified' }
    })
    refresh.mockImplementationOnce(async () => {
      plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: false } as NonNullable<typeof plan.view>
      return 'ok'
    })
    await billing.run('buy', product.sku)
    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith('huawei_billing', {
      owner: 'first',
      request: { action: 'buy', sku: product.sku },
    })
    expect(billing.message).toBe('active')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('discards a restore result after a PC account change', async () => {
    const { account, billing, refresh } = setup()
    call.mockImplementationOnce(async () => {
      account.setAuth('new', 'Other', 'other@example.com', 'other')
      account.setRefreshToken('other-lease')
      return { state: 'verified' }
    })
    await billing.run('restore')
    expect(refresh).not.toHaveBeenCalled()
    expect(billing.message).toBe('')
    expect(billing.pending).toBeUndefined()
  })

  it('requires an owner and an activated lease before using the store', async () => {
    const { account, billing } = setup()
    account.setRefreshToken('')
    await billing.run('manage')
    account.setAuth('ticket', 'Test', 'test@example.com')
    account.setRefreshToken('lease')
    await billing.run('products')
    expect(call).not.toHaveBeenCalled()
  })
})
