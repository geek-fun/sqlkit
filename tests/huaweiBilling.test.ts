/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import { invoke } from '@tauri-apps/api/core'
import { createPinia, setActivePinia } from 'pinia'
import { billingStatus } from '@/mobile/billingStatus'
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
  await billing.run('products')
  await billing.run('buy', product.sku)
  expect(call).toHaveBeenCalledTimes(1)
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

it('requires fresh entitlement data before offering another purchase', async () => {
  const { billing, plan } = setup()
  plan.view = { cloudExpiresAt: '2099-01-01', ultimateActive: true, cached: true } as NonNullable<typeof plan.view>
  await billing.run('products')
  expect(billing.status.action).toBe('refresh')
  expect(billing.hasSubscription).toBe(false)
  expect(call).not.toHaveBeenCalled()
})

it('does not reopen offers from a late price response after dismissal', async () => {
  const { billing } = setup()
  call.mockResolvedValueOnce({
    products: [product],
  })
  const loading = billing.run('products')
  billing.closeOffers()
  await loading
  expect(billing.products).toEqual([])
  expect(billing.browsing).toBe(false)
})

describe('billing status and local feature access', () => {
  const until = '2099-03-30T12:00:00Z'
  const view = {
    sessionPhase: 'signed-in',
    ultimateActive: true,
    localUltimate: true,
    cached: false,
    ultimateExpiresAt: until,
    cloudExpiresAt: null,
    versionLocked: false,
    appReleaseDate: '',
    cancelScheduledAt: null,
    versionLockHorizon: null,
    lastError: null,
    fetchedAtMs: 1,
  }
  const subscription = {
    kind: 'subscription',
    huawei: true,
    trial: false,
    renews: true,
    until,
  } as const

  it('distinguishes a standalone trial from a renewing store trial', () => {
    const { billing, plan } = setup()
    plan.view = {
      ...view,
      cloudExpiresAt: until,
      paidExpiresAt: null,
      billing: { kind: 'trial', until },
    }
    expect(billing.hasSubscription).toBe(false)
    expect(plan.planLabel).toBe('trial')
    expect(plan.isLocalUltimate).toBe(true)
    expect(billing.status).toEqual({
      title: 'trial',
      detail: 'trialCloudEnds',
      until,
      action: 'plans',
    })
    plan.view.cloudExpiresAt = null
    expect(billing.status.detail).toBe('trialEnds')
    plan.view.cloudExpiresAt = until
    plan.view.billing = { ...subscription, trial: true }
    expect(billing.hasSubscription).toBe(false)
    expect(billing.status).toEqual({
      title: 'trial',
      detail: 'renews',
      until,
      action: 'manage',
    })
  })

  it('prioritizes an unresolved payment over trial messaging until access is confirmed', async () => {
    const { billing, plan } = setup()
    plan.view = {
      ...view,
      cloudExpiresAt: until,
      paidExpiresAt: null,
      billing: { kind: 'trial', until },
    }
    billing.products = [product]
    call.mockRejectedValueOnce('pending').mockRejectedValueOnce('storeNetwork')
    await billing.run('buy', product.sku)
    expect(billing.status).toEqual({ title: 'pending', action: 'recover' })
    await billing.run('restore')
    expect(billing.status).toEqual({ title: 'pending', action: 'recover' })
    await billing.run('products')
    expect(call).toHaveBeenCalledTimes(2)
    plan.view = { ...view, billing: subscription, cloudExpiresAt: until }
    expect(billing.status.action).toBe('manage')
  })

  it('displays cancellation without revoking paid access or using the cancellation date as expiry', () => {
    const { billing, plan } = setup()
    plan.view = {
      ...view,
      cloudExpiresAt: until,
      cancelScheduledAt: '2026-01-01',
      billing: { ...subscription, renews: false },
    }
    expect(billing.status).toEqual({
      title: 'ultimate',
      detail: 'stops',
      until,
      action: 'manage',
    })
    expect(billing.hasSubscription).toBe(true)
    expect(plan.isLocalUltimate).toBe(true)
  })

  it('does not infer a renewal from local access, a stale date or another store', () => {
    expect(billingStatus(view).detail).toBe('unconfirmed')
    expect(billingStatus({
      ...view,
      billing: { ...subscription, renews: null },
    }).detail).toBe('unconfirmed')
    expect(billingStatus({
      ...view,
      billing: { ...subscription, huawei: false },
    }).action).toBe('otherStore')
    expect(billingStatus({ ...view, billing: subscription }, Date.parse(until)).action).toBe('refresh')
    expect(billingStatus({ ...view, billing: subscription, lastError: 'offline' }).action).toBe('refresh')
    expect(billingStatus({
      ...view,
      billing: { kind: 'ended' },
      ultimateActive: false,
    }).title).toBe('ended')
    expect(billingStatus({ ...view, versionLocked: true, ultimateActive: false })).toEqual({
      title: 'localOnly',
      detail: 'retained',
      action: 'plans',
    })
    expect(billingStatus({
      ...view,
      versionLocked: true,
      ultimateActive: false,
      localUltimate: false,
    }).title).toBe('community')
    expect(billingStatus({
      ...view,
      billing: { kind: 'lifetime' },
    }).action).toBeUndefined()
  })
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

it('does not fetch the plan twice when sign-in finishes during an unfinished-order check', async () => {
  const { billing, plan, refresh } = setup()
  call.mockResolvedValueOnce({ state: 'empty' })
  const check = billing.run('resume')
  plan.view = { ultimateActive: true, cloudExpiresAt: '2099-01-01', cached: false } as NonNullable<typeof plan.view>
  await check
  expect(refresh).not.toHaveBeenCalled()
  expect(billing.hasSubscription).toBe(true)
})

it('detects a shared plan bought elsewhere when a free account returns to the app', async () => {
  const { billing, plan, refresh } = setup()
  plan.view = { ultimateActive: false, cached: false } as NonNullable<typeof plan.view>
  call.mockResolvedValueOnce({ state: 'empty' })
  refresh.mockImplementationOnce(async () => {
    plan.view = { ultimateActive: true, cloudExpiresAt: '2099-01-01', cached: false } as NonNullable<typeof plan.view>
    return 'ok'
  })
  await billing.run('resume')
  expect(refresh).toHaveBeenCalledWith(true)
  expect(billing.hasSubscription).toBe(true)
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
  plan.view = {
    ultimateActive: true,
    cloudExpiresAt: '2099-01-01',
    paidExpiresAt: null,
    cached: false,
  } as NonNullable<typeof plan.view>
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

  it('keeps eligible periods read-only until the store validates the prices', async () => {
    const { account, billing, refresh } = setup()
    const unavailable = {
      products: [product],
      terms: ['month', 'year'],
      unavailable: 'storeSignIn',
    }
    call.mockResolvedValueOnce(unavailable).mockResolvedValueOnce({
      products: [product],
    }).mockResolvedValueOnce(unavailable)
    await billing.run('products')
    expect(billing.terms).toEqual(['month', 'year'])
    expect(billing.products).toEqual([])
    expect(billing.message).toBe('storeSignIn')
    await billing.run('buy', product.sku)
    expect(call).toHaveBeenCalledTimes(1)
    expect(refresh).not.toHaveBeenCalled()
    await billing.run('products')
    expect(billing.products).toEqual([product])
    expect(billing.terms).toEqual([])
    expect(billing.failed).toBe(false)
    await billing.run('products')
    account.clearAuth()
    expect(billing.terms).toEqual([])
    expect(billing.message).toBe('')
  })

  it.each([
    ['network', 'catalogFailed'],
    ['account_storage', 'sessionUnavailable'],
    ['storeBusy', 'storeBusy'],
    ['storeAuthorization', 'storeAuthorization'],
    ['storeProduct', 'storeProduct'],
    ['unavailable', 'catalogFailed'],
    ['sensitive error data', 'catalogFailed'],
  ])('does not suggest restoring an order on catalog error %s', async (code, message) => {
    const { billing } = setup()
    call.mockRejectedValueOnce(code)
    await billing.run('products')
    expect(billing.message).toBe(message)
    expect(billing.failed).toBe(true)
    expect(billing.products).toEqual([])
    expect(call).toHaveBeenCalledTimes(1)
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
