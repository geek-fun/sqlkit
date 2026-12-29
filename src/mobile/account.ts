import type { DeviceLimitInfo } from '@/store/deviceStore'
import { invoke } from '@tauri-apps/api/core'
import { shallowRef } from 'vue'
import { openOhosLink } from './ohos'
import { isMobile, isOhos } from './platform'

export type AccountPage = 'login' | 'register' | 'reset' | 'manage' | 'replace' | 'consent'
export type MobileIdentity = { handle: string, accountId: string, email: string }
export type MobileProviders = { apple: boolean, google: boolean }
export type DesktopIdentity = MobileIdentity & { username?: string } & (
  | { refreshToken: string }
  | { limitInfo: DeviceLimitInfo }
)
export type AuthResult = MobileIdentity | DesktopIdentity | { confirmation: string, model: string, deviceClass: 'phone' | 'tablet' } | { registration: string }

export const accountPage = shallowRef<AccountPage | null>(null)
export const accountBusy = shallowRef(false)
export const openAccount = (page: AccountPage = 'manage') => {
  if (!accountBusy.value)
    accountPage.value = page
}

export const accountRequest = <T>(action: string, fields: Record<string, unknown> = {}) =>
  invoke<T>(isOhos && !isMobile
    ? 'ohos_account'
    : 'mobile_account', {
    request: { action, ...fields },
  })

export const restoreMobile = async () => {
  const record = await accountRequest<MobileIdentity | null>('restore')
  if (!record?.handle || !record.accountId)
    return null
  return {
    token: record.handle,
    userId: record.accountId,
    username: record.email,
    email: record.email,
  }
}

export const openPlan = (desktop: () => unknown) => {
  if (isOhos && !isMobile)
    return openOhosLink('pricing')
  if (isMobile)
    openAccount()
  else return desktop()
}
