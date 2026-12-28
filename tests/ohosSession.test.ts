import { invoke } from '@tauri-apps/api/core'
import { createPinia, setActivePinia } from 'pinia'
import { clearPcSession, persistPcSession, restorePcSession } from '@/mobile/ohosSession'
import { useAccountStore } from '@/store/accountStore'
import { useEntitlementStore } from '@/store/entitlementStore'

jest.mock('@/mobile/platform', () => ({ isOhos: true, isMobile: false }))

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))

const session = {
  userId: 'owner',
  email: 'pc@example.com',
  username: 'PC',
  refreshToken: 'lease',
}
const call = jest.mocked(invoke)
beforeEach(() => call.mockReset())

it('uses the device lease to restore a session without saving access tokens', async () => {
  call.mockResolvedValueOnce(session).mockResolvedValueOnce({ access_token: 'access', refresh_token: 'next' })
  const restored = await restorePcSession()
  expect(restored).toEqual({ ...session, token: 'access', refreshToken: 'next' })
  expect(call).toHaveBeenNthCalledWith(2, 'rotate_session_now', { refreshToken: 'lease' })
  await persistPcSession(restored!)
  expect(call).toHaveBeenLastCalledWith('ohos_session', {
    request: {
      action: 'save',
      record: { ...session, refreshToken: 'next' },
    },
  })
})

it('clears rejected leases while retaining them on transient network failures', async () => {
  call.mockResolvedValueOnce(session).mockRejectedValueOnce('network')
  await expect(restorePcSession()).rejects.toBe('network')
  expect(call).toHaveBeenCalledTimes(2)
  call.mockResolvedValueOnce(session).mockRejectedValueOnce('{"error_type":"SESSION_REJECTED"}')
  expect(await restorePcSession()).toBeNull()
  expect(call).toHaveBeenLastCalledWith('ohos_session', {
    request: { action: 'clear' },
  })
})

it('does not restore partial credentials or race a delayed write against sign-out', async () => {
  call.mockResolvedValueOnce({ userId: 'owner' })
  expect(await restorePcSession()).toBeNull()
  let reject!: (reason: string) => void
  call.mockReturnValueOnce(new Promise((_, fail) => {
    reject = fail
  }))
  const saving = persistPcSession(session)
  const clearing = clearPcSession()
  await Promise.resolve()
  await Promise.resolve()
  expect(call).toHaveBeenCalledTimes(2)
  reject('account_storage')
  await expect(saving).rejects.toBe('account_storage')
  await clearing
  expect(call).toHaveBeenLastCalledWith('ohos_session', {
    request: { action: 'clear' },
  })
})

it('keeps a newer sign-in when a previous lease is rejected late', async () => {
  let reject!: (reason: string) => void
  call.mockResolvedValueOnce(session).mockReturnValueOnce(new Promise((_, fail) => {
    reject = fail
  }))
  const pending = restorePcSession()
  await Promise.resolve()
  await persistPcSession({ ...session, refreshToken: 'new-lease' })
  reject('{"error_type":"SESSION_REJECTED"}')
  expect(await pending).toBeNull()
  expect(call).toHaveBeenCalledTimes(3)
  expect(call).toHaveBeenLastCalledWith('ohos_session', {
    request: {
      action: 'save',
      record: { ...session, refreshToken: 'new-lease' },
    },
  })
})

describe('sign-out on HarmonyOS PC', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useAccountStore().setAuth('access', session.username, session.email, session.userId)
    useAccountStore().setRefreshToken(session.refreshToken)
    call.mockResolvedValue(undefined)
  })

  it('keeps the session available for retry when removal fails', async () => {
    call.mockImplementation(async (name) => {
      if (name === 'ohos_session')
        throw new Error('account_storage')
    })
    await expect(useEntitlementStore().clearSessionState()).rejects.toThrow('account_storage')
    expect(useAccountStore().refreshToken).toBe(session.refreshToken)
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('drops expired credentials even if the device is locked', async () => {
    const plan = useEntitlementStore()
    call.mockImplementation(async (name) => {
      if (name === 'refresh_entitlement')
        return { sessionPhase: 'expired' }
      if (name === 'ohos_session')
        throw new Error('account_storage')
    })
    await expect(plan.refreshEntitlement(true)).resolves.toBe('lost')
    expect(plan.sessionLostNotice).toBeGreaterThan(0)
    expect(plan.sessionRemovalFailed).toBe(true)
    expect(plan.view).toBeNull()
    expect(useAccountStore().isLoggedIn).toBe(false)
    expect(call).toHaveBeenCalledWith('clear_entitlement')
  })

  it('does not clear a newer login after a delayed sign-out', async () => {
    const account = useAccountStore()
    const clearing = useEntitlementStore().clearSessionState()
    account.setAuth('new', 'New', 'new@example.com', 'new')
    account.setRefreshToken('new-lease')
    await clearing
    expect(account.refreshToken).toBe('new-lease')
    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith('ohos_session', {
      request: { action: 'clear' },
    })
  })

  it('clears a concurrent rotation before revoking the latest lease', async () => {
    const account = useAccountStore()
    const clearing = useEntitlementStore().clearSessionState()
    account.applySessionRefresh(session.refreshToken, 'rotated', 'next')
    await persistPcSession(account)
    await clearing
    expect(call.mock.calls.slice(0, 3).map(([, args]) => (args as { request: { action: string } }).request.action))
      .toEqual(['clear', 'save', 'clear'])
    expect(call).toHaveBeenCalledWith('revoke_session', { refreshToken: 'next' })
    expect(account.isLoggedIn).toBe(false)
  })
})
