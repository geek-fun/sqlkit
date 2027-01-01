/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import type { EntitlementView } from '@/common'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { MAX_ENTITLEMENT_TIMER_MS, nearestEntitlementDeadline } from '@/common'
import { useEntitlementRefresh } from '@/composables'
import { useAccountStore } from '@/store/accountStore'
import { useEntitlementStore } from '@/store/entitlementStore'

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))
jest.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: jest.fn(),
}))

const makeView = (overrides: Partial<EntitlementView> = {}): EntitlementView => ({
  ultimateActive: true,
  cloudActive: true,
  versionLocked: false,
  localUltimate: true,
  appReleaseDate: '2026-09-12',
  cloudExpiresAt: '2026-12-31T12:00:10.000Z',
  ultimateExpiresAt: '2026-12-31T12:00:10.000Z',
  versionLockHorizon: '2026-12-31T12:00:10.000Z',
  cancelScheduledAt: null,
  cached: false,
  fetchedAtMs: Date.now(),
  sessionPhase: 'signed-in',
  lastError: null,
  ...overrides,
})

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

describe('useEntitlementRefresh', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-31T12:00:00.000Z'))
    setVisibility('visible')
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('refreshes at the earliest active deadline and retries at 1m then 5m before stopping', async () => {
    const account = useAccountStore()
    account.setAuth('tok-1', 'Alice', 'alice@example.com', 'acc-1')
    account.setRefreshToken('lease-1')
    const entitlement = useEntitlementStore()
    // Cloud expires in 10s, local benefit in 1h -> nearest deadline must be 10s.
    entitlement.view = makeView({
      cloudExpiresAt: '2026-12-31T12:00:10.000Z',
      ultimateExpiresAt: '2026-12-31T13:00:00.000Z',
    })
    expect(nearestEntitlementDeadline(entitlement.view, Date.now())).toBe(
      Date.parse('2026-12-31T12:00:10.000Z'),
    )
    const refresh = jest.spyOn(entitlement, 'refreshEntitlement').mockResolvedValue('ok')

    const scope = effectScope()
    scope.run(() => useEntitlementRefresh())

    await jest.advanceTimersByTimeAsync(9_999)
    expect(refresh).toHaveBeenCalledTimes(0)

    // Crosses expiry boundary while staying in foreground.
    await jest.advanceTimersByTimeAsync(1)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenLastCalledWith(true)

    // New period not yet returned -> retry after 1 minute.
    await jest.advanceTimersByTimeAsync(59_999)
    expect(refresh).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(refresh).toHaveBeenCalledTimes(2)

    // Still missing -> final retry after 5 more minutes.
    await jest.advanceTimersByTimeAsync(5 * 60_000 - 1)
    expect(refresh).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(1)
    expect(refresh).toHaveBeenCalledTimes(3)

    // Bounded: no further automatic retries for the expired cloud deadline before the later local deadline.
    await jest.advanceTimersByTimeAsync(50 * 60_000)
    expect(refresh).toHaveBeenCalledTimes(3)

    // Once the later local deadline also expires, it runs its own bounded checks and stops.
    await jest.advanceTimersByTimeAsync(60 * 60_000)
    expect(refresh).toHaveBeenCalledTimes(6)

    scope.stop()
  })

  it('cancels retries once a confirmed new billing period arrives', async () => {
    const account = useAccountStore()
    account.setAuth('tok-1', 'Alice', 'alice@example.com', 'acc-1')
    account.setRefreshToken('lease-1')
    const entitlement = useEntitlementStore()
    entitlement.view = makeView({
      cloudExpiresAt: '2026-12-31T12:00:10.000Z',
      ultimateExpiresAt: '2026-12-31T12:00:10.000Z',
    })
    let callCount = 0
    const refresh = jest.spyOn(entitlement, 'refreshEntitlement').mockImplementation(async () => {
      callCount += 1
      if (callCount === 2) {
        entitlement.view = makeView({
          cloudExpiresAt: '2027-01-31T12:00:10.000Z',
          ultimateExpiresAt: '2027-01-31T12:00:10.000Z',
          fetchedAtMs: Date.now(),
        })
      }
      return 'ok'
    })

    const scope = effectScope()
    scope.run(() => useEntitlementRefresh())

    await jest.advanceTimersByTimeAsync(10_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(60_000)
    expect(refresh).toHaveBeenCalledTimes(2)

    // Confirmed renewal cancels the 5-minute retry timer.
    await jest.advanceTimersByTimeAsync(10 * 60_000)
    expect(refresh).toHaveBeenCalledTimes(2)

    scope.stop()
  })

  it('defers checks while backgrounded and refreshes when returning to foreground', async () => {
    const account = useAccountStore()
    account.setAuth('tok-1', 'Alice', 'alice@example.com', 'acc-1')
    account.setRefreshToken('lease-1')
    const entitlement = useEntitlementStore()
    entitlement.view = makeView({
      cloudExpiresAt: '2026-12-31T12:00:10.000Z',
      ultimateExpiresAt: '2026-12-31T12:00:10.000Z',
    })
    const refresh = jest.spyOn(entitlement, 'refreshEntitlement').mockResolvedValue('ok')

    const scope = effectScope()
    scope.run(() => useEntitlementRefresh())

    setVisibility('hidden')
    document.dispatchEvent(new Event('visibilitychange'))

    // Cross expiry while hidden -> must not refresh in background.
    await jest.advanceTimersByTimeAsync(120_000)
    expect(refresh).toHaveBeenCalledTimes(0)

    // Return to foreground -> refreshes once without duplicating.
    setVisibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(1)

    scope.stop()
  })

  it('cancels pending timers on account switch, logout, or scope disposal', async () => {
    const account = useAccountStore()
    account.setAuth('tok-1', 'Alice', 'alice@example.com', 'acc-1')
    account.setRefreshToken('lease-1')
    const entitlement = useEntitlementStore()
    entitlement.view = makeView({
      cloudExpiresAt: '2026-12-31T12:00:10.000Z',
      ultimateExpiresAt: '2026-12-31T12:00:10.000Z',
    })
    const refresh = jest.spyOn(entitlement, 'refreshEntitlement').mockResolvedValue('ok')

    const scope = effectScope()
    scope.run(() => useEntitlementRefresh())

    // Switch account before deadline -> old timer cancelled.
    account.setAuth('tok-2', 'Bob', 'bob@example.com', 'acc-2')
    entitlement.view = null
    await jest.advanceTimersByTimeAsync(20_000)
    expect(refresh).toHaveBeenCalledTimes(0)

    // New deadline for Bob, then logout cancels timer.
    entitlement.view = makeView({
      cloudExpiresAt: '2026-12-31T12:00:30.000Z',
      ultimateExpiresAt: '2026-12-31T12:00:30.000Z',
    })
    account.clearAuth()
    await jest.advanceTimersByTimeAsync(20_000)
    expect(refresh).toHaveBeenCalledTimes(0)

    // New login, then unmount cancels timer.
    account.setAuth('tok-3', 'Carol', 'carol@example.com', 'acc-3')
    entitlement.view = makeView({
      cloudExpiresAt: '2026-12-31T12:00:50.000Z',
      ultimateExpiresAt: '2026-12-31T12:00:50.000Z',
    })
    scope.stop()
    await jest.advanceTimersByTimeAsync(60_000)
    expect(refresh).toHaveBeenCalledTimes(0)
  })

  it('guards long yearly periods against 32-bit setTimeout overflow', async () => {
    const account = useAccountStore()
    account.setAuth('tok-1', 'Alice', 'alice@example.com', 'acc-1')
    account.setRefreshToken('lease-1')
    const entitlement = useEntitlementStore()
    const yearlyEnd = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
    entitlement.view = makeView({
      cloudExpiresAt: yearlyEnd,
      ultimateExpiresAt: yearlyEnd,
    })
    const refresh = jest.spyOn(entitlement, 'refreshEntitlement').mockResolvedValue('ok')

    const scope = effectScope()
    scope.run(() => useEntitlementRefresh())

    // Advancing past one MAX_ENTITLEMENT_TIMER_MS chunk must NOT prematurely refresh.
    await jest.advanceTimersByTimeAsync(MAX_ENTITLEMENT_TIMER_MS + 1000)
    expect(refresh).toHaveBeenCalledTimes(0)

    scope.stop()
  })

  it('prevents overlapping concurrent refreshes on rapid foreground events', async () => {
    const account = useAccountStore()
    account.setAuth('tok-1', 'Alice', 'alice@example.com', 'acc-1')
    account.setRefreshToken('lease-1')
    const entitlement = useEntitlementStore()
    entitlement.view = makeView({
      cloudExpiresAt: '2026-12-31T11:59:00.000Z',
      ultimateExpiresAt: '2026-12-31T11:59:00.000Z',
      fetchedAtMs: Date.now() - 10 * 60_000,
    })
    let release!: () => void
    const refresh = jest.spyOn(entitlement, 'refreshEntitlement').mockImplementation(
      () => new Promise((resolve) => {
        release = () => resolve('ok')
      }),
    )

    const scope = effectScope()
    scope.run(() => useEntitlementRefresh())

    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(refresh).toHaveBeenCalledTimes(1)

    release()
    await Promise.resolve()
    scope.stop()
  })
})
