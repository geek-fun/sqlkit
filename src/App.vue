<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { storeToRefs } from 'pinia'
import { onMounted, onUnmounted, watch } from 'vue'
import { RouterView } from 'vue-router'
import {
  cancelAvatarRenewal,
  configureAvatarRefresh,
  createSessionLifecycle,
  ensureFreshAvatar,
  parseJwtStringClaim,
  resolveAvatarExpiresSec,
} from '@/common'
import DeviceReplaceDialog from '@/components/DeviceReplaceDialog.vue'
import AppLayout from '@/components/layout/AppLayout.vue'
import AppNotifications from '@/components/ui/notification/AppNotifications.vue'
import UpdateNotification from '@/components/UpdateNotification.vue'
import UpgradeDialog from '@/components/upgrade/UpgradeDialog.vue'
import { openUpgradeDialog } from '@/components/upgrade/upgradeDialogService'
import { useEntitlementRefresh } from '@/composables'
import { disposeAgentRuntime } from '@/composables/agentRuntime'
import { useAppUpdater } from '@/composables/useAppUpdater'
import { toast } from '@/composables/useNotifications'
import { restoreMobile } from '@/mobile/account'
import { useHuaweiBilling } from '@/mobile/huaweiBilling'
import MobileAccount from '@/mobile/MobileAccount.vue'
import { persistPcSession, restorePcSession } from '@/mobile/ohosSession'
import { hasDesktopShell, isMobile, isOhos } from '@/mobile/platform'
import { useAccountStore } from '@/store/accountStore'
import { ThemeType, useAppStore } from '@/store/appStore'
import { useDataStudioStore } from '@/store/dataStudioStore'
import { useDeviceStore } from '@/store/deviceStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { currentBcp47Locale, lang } from './lang'

const appStore = useAppStore()
const { themeType } = storeToRefs(appStore)
const accountStore = useAccountStore()
if (isOhos && isMobile) {
  useHuaweiBilling().listen()
}
const entitlementStore = useEntitlementStore()
useEntitlementRefresh()
const deviceStore = useDeviceStore()
const { checkForUpdates } = useAppUpdater()

// Apply theme immediately on store hydration (before first render) and whenever it changes
watch(themeType, (newTheme) => {
  appStore.setThemeType(newTheme)
}, { immediate: true })

if (isOhos && !isMobile) {
  watch(() => accountStore.refreshToken, (lease) => {
    if (lease)
      void persistPcSession(accountStore).catch(() => toast.error(lang.global.t('mobileAccount.storage')))
  }, { flush: 'sync' })
  watch(() => appStore.uiThemeType, (theme) => {
    void invoke('set_ohos_window_theme', { dark: theme === ThemeType.DARK })
      .catch(error => console.warn('Could not update window button appearance', error))
  }, { immediate: true })
}

// Device payloads report the effective UI locale (geek-fun/sqlkit#209) —
// pushed before session start and refreshed whenever the language changes.
const pushUiLocale = () => invoke('set_ui_locale', {
  locale: currentBcp47Locale(),
})
watch(() => lang.global.locale.value, pushUiLocale)

// The avatar is a signed, expiring credential — renew it through the same
// single-flight path the `<img>` error handler and the renewal timer use.
configureAvatarRefresh({
  read: () => ({ url: accountStore.avatar, expiresAtSec: accountStore.avatarExpiresAt }),
  apply: (url, expiresAtSec) => accountStore.setAvatar(url, expiresAtSec),
  fetch: async () => {
    // Handoffs from older console builds can omit userId — the JWT carries
    // the stable account id.
    const userId = accountStore.userId || parseJwtStringClaim(accountStore.token, 'id') || ''
    if (!accountStore.token || !userId)
      throw new Error('avatar refresh requires an authenticated session')
    const result = await invoke<{ avatarUrl?: string, expiresAt?: number | null }>(
      'refresh_avatar',
      { token: accountStore.token, userId },
    )
    return { avatarUrl: result.avatarUrl ?? '', expiresAtSec: result.expiresAt ?? null }
  },
})

const sessionLifecycle = createSessionLifecycle({
  read: () => ({ token: accountStore.token, refreshToken: accountStore.refreshToken, revision: accountStore.sessionRevision }),
  authenticate: (payload) => {
    entitlementStore.view = null
    entitlementStore.sessionRejections = 0
    deviceStore.$reset()
    const avatar = payload.avatar ?? ''
    accountStore.setAuth(
      payload.token,
      payload.username ?? '',
      payload.email ?? '',
      payload.userId ?? '',
      avatar,
      resolveAvatarExpiresSec(avatar, payload.avatarExpiresAt ?? 0) ?? 0,
    )
    if (isMobile)
      accountStore.setRefreshToken(payload.token)
    else if (isOhos && payload.refreshToken)
      accountStore.setRefreshToken(payload.refreshToken)
  },
  applyRotation: payload => accountStore.applySessionRefresh(payload.previousRefreshToken, payload.accessToken, payload.refreshToken),
  seed: payload => entitlementStore.seedFromHandoff(payload),
  hydrate: () => entitlementStore.hydrate(),
  refresh: () => entitlementStore.refreshEntitlement(true),
  ensureFreshAvatar: () => isMobile
    ? Promise.resolve()
    : ensureFreshAvatar(),
  // Mobile sign-in must not register a desktop activation or replace a desktop device.
  activate: force => isMobile
    ? Promise.resolve()
    : deviceStore.ensureActivated(force),
  clearCache: () => entitlementStore.clearCachedEntitlement(),
  rotate: refreshToken => invoke('rotate_session_now', { refreshToken }),
  listenAuth: handler => !hasDesktopShell
    ? Promise.resolve(() => {})
    : listen('sqlkit://auth', event => handler(event.payload as Parameters<typeof handler>[0])),
  listenRotation: handler => listen('session-refreshed', event => handler(event.payload as Parameters<typeof handler>[0])),
  restoreSession: isMobile
    ? restoreMobile
    : isOhos ? restorePcSession : undefined,
  consumeAuth: () => invoke('consume_pending_auth'),
})

const retryPcSession = () => {
  // Startup already reported the failure. Retry without repeating the toast on every focus.
  void sessionLifecycle.retryRestore().catch(() => {})
}

let archivePurgeTimer: ReturnType<typeof setInterval> | undefined
const purgeArchives = () => useDataStudioStore().purgeExpiredArchivedSessions().catch(() => {})

onMounted(async () => {
  void purgeArchives()
  archivePurgeTimer = setInterval(purgeArchives, 60 * 60 * 1000)
  if (hasDesktopShell)
    checkForUpdates(false)

  // Tray → "Stopped (subscription required)" opens the upgrade dialog.
  listen('mcp-bridge://subscription', () => openUpgradeDialog('mcp_bridge')).catch(() => {})

  if (isOhos && !isMobile) {
    window.addEventListener('online', retryPcSession)
    window.addEventListener('focus', retryPcSession)
  }
  await pushUiLocale()
  try {
    await sessionLifecycle.start()
  }
  catch (error) {
    if (!isMobile && !isOhos)
      throw error
    if (isOhos && !isMobile && error !== 'account_storage') {
      toast.error(lang.global.t('mobileAccount.network'))
      return
    }
    toast.error(lang.global.t('mobileAccount.storage'))
  }
})

onUnmounted(() => {
  clearInterval(archivePurgeTimer)
  disposeAgentRuntime()
  window.removeEventListener('online', retryPcSession)
  window.removeEventListener('focus', retryPcSession)
  sessionLifecycle.dispose()
  cancelAvatarRenewal()
})

// The store resolves the loss; surface the single notice.
watch(
  () => entitlementStore.sessionLostNotice,
  (noticeAt) => {
    if (!noticeAt)
      return
    toast.warning(lang.global.t('plan.section.sessionLostSignedOut'))
    if (entitlementStore.sessionRemovalFailed)
      toast.error(lang.global.t('mobileAccount.storage'))
  },
)
</script>

<template>
  <AppLayout>
    <RouterView v-slot="{ Component }">
      <KeepAlive include="QueriesPage">
        <component :is="Component" />
      </KeepAlive>
    </RouterView>
  </AppLayout>
  <AppNotifications />
  <UpdateNotification v-if="hasDesktopShell" />
  <MobileAccount v-if="isMobile || isOhos" />
  <UpgradeDialog v-if="!isMobile" />
  <DeviceReplaceDialog v-if="!isMobile" />
</template>
