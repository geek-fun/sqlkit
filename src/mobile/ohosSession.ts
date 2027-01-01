import { invoke } from '@tauri-apps/api/core'
import { isSessionRejected } from '@/common/entitlement'

type PcSession = { userId: string, email: string, username: string, refreshToken: string }

let writes = Promise.resolve()

// Keep rotations and sign-out in order, even if an earlier write failed.
export const waitForPcSession = () => writes

const enqueue = (request: { action: 'save', record: PcSession } | { action: 'clear' }) => {
  writes = writes.catch(() => {}).then(() => invoke<void>('ohos_session', { request }))
  return writes
}

export const persistPcSession = ({ userId, email, username, refreshToken }: PcSession) =>
  enqueue({
    action: 'save',
    record: {
      userId,
      email,
      username,
      refreshToken,
    },
  })

export const clearPcSession = () => enqueue({ action: 'clear' })

export const restorePcSession = async () => {
  const pendingWrites = writes
  const record = await invoke<PcSession | null>('ohos_session', {
    request: { action: 'read' },
  })
  if (!record?.refreshToken || !record.userId)
    return null
  try {
    const rotated = await invoke<{ access_token: string, refresh_token: string }>('rotate_session_now', {
      refreshToken: record.refreshToken,
    })
    if (!rotated.access_token || !rotated.refresh_token)
      throw new Error('Invalid session')
    return { ...record, token: rotated.access_token, refreshToken: rotated.refresh_token }
  }
  catch (error) {
    if (!isSessionRejected(error))
      throw error
    // A new sign-in may have replaced the rejected lease during rotation.
    if (pendingWrites === writes)
      await clearPcSession()
    return null
  }
}
