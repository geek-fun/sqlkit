import { invoke } from '@tauri-apps/api/core'
import { persistPcSession, restorePcSession } from '@/mobile/ohosSession'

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
  const clearing = persistPcSession({ ...session, refreshToken: '' })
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
