<script setup lang="ts">
import { Check, Loader2, LogIn, LogOut, RefreshCw, UserPlus, X } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { SettingsFeedback } from '@/components/settings'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { InfoTip } from '@/components/ui/info-tip'
import { openUpgradeDialog } from '@/components/upgrade'
import { toast } from '@/composables/useNotifications'
import { openAccount } from '@/mobile/account'
import { hasDesktopShell, isMobile, isOhos } from '@/mobile/platform'
import { useAccountStore } from '@/store/accountStore'
import { useDeviceStore } from '@/store/deviceStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { WorkspaceSync, workspaceSyncVisible } from '@/sync'
import { openLoginUrl, openRegisterUrl } from '@/utils/authService'

const { t } = useI18n()
const entitlementStore = useEntitlementStore()
const accountStore = useAccountStore()
const deviceStore = useDeviceStore()
const refreshing = ref(false)

onMounted(() => {
  if (accountStore.isLoggedIn)
    void entitlementStore.refreshEntitlement(false).catch(() => toast.error(t('mobileAccount.storage')))
})

const versionStateText = computed(() => {
  if (entitlementStore.planLabel === 'trial')
    return ''
  const release = entitlementStore.view?.appReleaseDate
  if (entitlementStore.isLocalUltimate) {
    return entitlementStore.view?.versionLocked
      ? t('plan.section.versionPermanent')
      : t('plan.section.subscriptionActive')
  }
  // Unknown (no answer yet) or failed check: say nothing rather than render a
  // sentence with an empty date placeholder that asserts a server-side fact.
  if (entitlementStore.view === null || entitlementStore.hasEntitlementError)
    return ''
  return t('plan.section.versionLockedOut', { date: release ?? '' })
})

const expiryText = computed(() => {
  if (entitlementStore.sessionExpired)
    return ''
  const expiresAt = entitlementStore.view?.ultimateExpiresAt
  if (!expiresAt || !entitlementStore.isUltimateActive)
    return ''
  return t('plan.section.expiresAt', {
    time: new Date(expiresAt).toLocaleDateString(),
  })
})

const expiryDetailText = computed(() => {
  if (entitlementStore.sessionExpired)
    return ''
  const expiresAt = entitlementStore.view?.ultimateExpiresAt
  if (!expiresAt || !entitlementStore.isUltimateActive)
    return ''
  return t('plan.section.expiresAt', {
    time: new Date(expiresAt).toLocaleString(),
  })
})

const hasStatusNotice = computed(() =>
  (!entitlementStore.isLocalUltimate && Boolean(versionStateText.value))
  || entitlementStore.cancelScheduled
  || entitlementStore.sessionExpired
  || (accountStore.isLoggedIn && !accountStore.refreshToken && Boolean(deviceStore.activationError))
  || (entitlementStore.hasEntitlementError && accountStore.isLoggedIn),
)

const compareRows = [
  { key: 'plan.compare.ai' },
  { key: 'plan.compare.er_diagram' },
  { key: 'plan.compare.transfer', available: !isOhos },
  { key: 'plan.compare.ssh' },
  { key: 'plan.compare.mcp', available: hasDesktopShell },
  { key: 'plan.compare.versionLock' },
].filter(row => row.available !== false)

const accountFeedback = ref<{ state: 'idle' | 'pending' | 'success' | 'error', label: string, detail?: string }>({ state: 'idle', label: '' })
watch(() => accountStore.sessionRevision, () => {
  accountFeedback.value = { state: 'idle', label: '' }
})
const runAccountAction = async (operation: () => Promise<void>, label: string, success: string) => {
  if (refreshing.value)
    return
  refreshing.value = true
  accountFeedback.value = { state: 'pending', label }
  try {
    await operation()
    accountFeedback.value = { state: 'success', label: success }
  }
  catch (error) {
    const detail = error instanceof Error
      ? error.message
      : String(error)
    accountFeedback.value = {
      state: 'error',
      label: t('pages.settings.feedback.failed'),
      detail: isOhos && detail === 'account_storage'
        ? t('mobileAccount.storage')
        : detail,
    }
  }
  finally {
    refreshing.value = false
  }
}
const handleRefresh = () => runAccountAction(async () => {
  const result = await entitlementStore.refreshEntitlement(true)
  if (result === 'lost' || entitlementStore.hasEntitlementError)
    throw new Error(t('plan.section.checkFailed'))
}, t('pages.settings.feedback.refreshing'), t('pages.settings.feedback.refreshed'))
const handleLogin = () => !hasDesktopShell
  ? openLoginUrl()
  : runAccountAction(openLoginUrl, t('pages.settings.feedback.opening'), t('pages.settings.feedback.opened'))
const handleStartFree = () => !hasDesktopShell
  ? openRegisterUrl()
  : runAccountAction(openRegisterUrl, t('pages.settings.feedback.opening'), t('pages.settings.feedback.opened'))
const handleLogout = () => runAccountAction(() => entitlementStore.clearSessionState(), t('pages.settings.feedback.saving'), t('pages.settings.feedback.signedOut'))
</script>

<template>
  <Card>
    <CardContent class="px-5 py-4 space-y-4">
      <div class="plan-actions flex flex-wrap gap-3 items-center justify-between">
        <div class="plan-status flex flex-1 gap-2 min-w-0 items-center" :class="{ 'basis-52': isOhos }">
          <Badge
            v-if="!isOhos || accountStore.isLoggedIn || entitlementStore.planState !== 'unknown'"
            class="shrink-0"
            :variant="entitlementStore.isLocalUltimate && !entitlementStore.sessionExpired ? 'default' : 'secondary'"
          >
            <Loader2 v-if="entitlementStore.planState === 'checking'" class="mr-1 h-3 w-3 animate-spin" />
            {{ t(`plan.state.${entitlementStore.planLabel}`) }}
          </Badge>
          <span
            v-if="accountStore.isLoggedIn"
            class="text-sm text-muted-foreground truncate"
            :title="accountStore.email || accountStore.username"
          >
            {{ accountStore.email || accountStore.username }}
          </span>
          <span
            v-if="entitlementStore.isUltimateActive && entitlementStore.view?.versionLocked && versionStateText"
            class="text-xs text-muted-foreground flex shrink-0 gap-1 whitespace-nowrap items-center"
          >
            <span aria-hidden="true">·</span>
            <span>{{ t('plan.compare.versionLock') }}</span>
            <InfoTip :text="versionStateText" />
          </span>
          <InfoTip
            v-else-if="entitlementStore.isLocalUltimate && versionStateText"
            :text="versionStateText"
          />
          <span
            v-if="expiryText"
            class="text-xs text-muted-foreground shrink-0 whitespace-nowrap"
            :title="expiryDetailText"
          >
            <span aria-hidden="true" class="mr-1">·</span>{{ expiryText }}
          </span>
          <span v-if="!accountStore.isLoggedIn" class="text-xs text-muted-foreground truncate">
            {{ t('plan.section.notLoggedIn') }}
            <button v-if="!isOhos" class="text-primary-text underline cursor-pointer hover:opacity-80" :disabled="refreshing" @click="handleLogin">
              {{ t('plan.section.loginLink') }}
            </button>
          </span>
        </div>
        <div class="flex shrink-0 gap-2 items-center">
          <Button
            v-if="entitlementStore.sessionExpired"
            size="sm"
            :disabled="refreshing" @click="handleLogin"
          >
            {{ t('plan.section.loginLink') }}
          </Button>
          <Button
            v-else-if="accountStore.isLoggedIn"
            variant="outline"
            size="sm"
            :disabled="refreshing"
            @click="handleRefresh"
          >
            <RefreshCw v-if="refreshing" class="mr-2 h-4 w-4 animate-spin" />
            {{ t('plan.section.refresh') }}
          </Button>
          <Button
            v-if="!isMobile && accountStore.isLoggedIn && (isOhos || !entitlementStore.isLocalUltimate)"
            size="sm"
            @click="openUpgradeDialog()"
          >
            {{ t(isOhos && entitlementStore.isLocalUltimate ? 'plan.tab' : 'plan.upgrade.cta') }}
          </Button>
          <Button v-if="isMobile && accountStore.isLoggedIn" variant="outline" size="sm" @click="openAccount('manage')">
            {{ $t('mobileAccount.manage') }}
          </Button>
          <template v-if="!accountStore.isLoggedIn">
            <Button variant="outline" size="sm" :disabled="refreshing" @click="handleLogin">
              <LogIn class="mr-2 h-4 w-4" aria-hidden="true" />
              {{ t('mobileAccount.login') }}
            </Button>
            <Button size="sm" :disabled="refreshing" @click="handleStartFree">
              <UserPlus class="mr-2 h-4 w-4" aria-hidden="true" />
              {{ t('mobileAccount.register') }}
            </Button>
          </template>
          <Button
            v-if="accountStore.isLoggedIn"
            variant="ghost"
            size="sm"
            :disabled="refreshing" @click="handleLogout"
          >
            <LogOut class="mr-2 h-4 w-4" />
            {{ t('plan.section.logout') }}
          </Button>
        </div>
      </div>

      <div v-if="hasStatusNotice" class="flex flex-wrap gap-x-3 gap-y-1 items-center">
        <span v-if="!entitlementStore.isLocalUltimate && versionStateText" class="text-xs text-muted-foreground">
          {{ versionStateText }}
        </span>
        <span v-if="entitlementStore.cancelScheduled" class="text-xs text-amber-600">
          {{ t('plan.section.cancelScheduled') }}
        </span>
        <span v-if="entitlementStore.sessionExpired" class="text-xs text-amber-600">
          {{ t('plan.section.sessionExpired') }}
        </span>
        <span
          v-else-if="accountStore.isLoggedIn && !accountStore.refreshToken && deviceStore.activationError"
          class="text-xs text-amber-600"
        >
          {{ t('plan.section.deviceActivationFailed') }}
        </span>
        <span
          v-else-if="entitlementStore.hasEntitlementError && accountStore.isLoggedIn"
          class="text-xs text-destructive-text"
        >
          {{ t('plan.section.checkFailed') }}
        </span>
      </div>

      <SettingsFeedback v-bind="accountFeedback" />
      <WorkspaceSync v-if="workspaceSyncVisible && accountStore.isLoggedIn && !isMobile" />
      <div class="compare-wrap">
        <div class="compare-grid">
          <div class="compare-head compare-cell">
            {{ t('plan.gate.additive') }}
          </div>
          <div class="compare-head compare-cell compare-cell--plan">
            {{ t('plan.state.community') }}
          </div>
          <div class="compare-head compare-cell compare-cell--plan compare-cell--ultimate compare-cell--stack">
            <span>{{ t('plan.state.ultimate') }}</span>
            <span class="compare-recommend">{{ t('plan.gate.recommended') }}</span>
          </div>
          <template v-for="row in compareRows" :key="row.key">
            <div class="compare-cell compare-label">
              {{ t(row.key) }}
            </div>
            <div class="compare-cell compare-cell--plan">
              <X class="compare-no h-3.5 w-3.5" />
            </div>
            <div class="compare-cell compare-cell--plan compare-cell--ultimate">
              <Check class="compare-yes h-3.5 w-3.5" />
            </div>
          </template>
        </div>
      </div>
    </CardContent>
  </Card>
</template>

<style scoped>
.compare-wrap {
  margin: 0 -20px -20px;
  overflow: hidden;
}

.compare-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 84px 108px;
}

.compare-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 14px;
  font-size: var(--font-size-body);
  color: hsl(var(--foreground));
  border-top: 1px solid hsl(var(--border) / 0.7);
}

.compare-head {
  border-top: none;
  font-size: var(--font-size-dense);
  font-weight: 600;
  color: hsl(var(--muted-foreground));
}

.compare-head.compare-cell:first-child {
  font-weight: 500;
}

.compare-cell--plan {
  justify-content: center;
}

.compare-cell--ultimate {
  background-color: hsl(var(--primary) / 0.05);
}

.compare-cell--stack {
  flex-direction: column;
  justify-content: center;
  gap: 3px;
}

.compare-recommend {
  padding: 1px 8px;
  border-radius: 999px;
  background-color: hsl(var(--primary) / 0.12);
  color: hsl(var(--primary-text));
  font-size: var(--font-size-caption);
  font-weight: 700;
  white-space: nowrap;
}

.compare-yes {
  color: hsl(var(--primary-text));
}

.compare-no {
  color: hsl(var(--muted-foreground));
}
</style>
