<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { Loader2, LogOut, RefreshCw, Settings } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { createAvatarFailureGuard, refreshAvatar } from '@/common'
import DefaultAvatar from '@/components/DefaultAvatar.vue'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/composables/useNotifications'
import { openAccount } from '@/mobile/account'
import { openOhosLink } from '@/mobile/ohos'
import { isMobile, isOhos } from '@/mobile/platform'
import { useAccountStore } from '@/store/accountStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { GEEKFUN_BASE_URL as CONSOLE_BASE_URL, isSafeAvatarUrl, openLoginUrl, openRegisterUrl } from '@/utils/authService'
import SignedOutAvatar from './SignedOutAvatar.vue'

const { t } = useI18n()
const accountStore = useAccountStore()
const entitlementStore = useEntitlementStore()
const refreshing = ref(false)
const recovering = ref(false)
const signingOut = ref(false)
const open = ref(false)

const planBadge = computed(() => {
  if (recovering.value) {
    return {
      label: t('plan.state.checking'),
      cls: 'bg-muted text-muted-foreground border-transparent',
    }
  }
  const s = entitlementStore.planState
  if (entitlementStore.sessionExpired) {
    return {
      label: t(`plan.state.${entitlementStore.planLabel}`),
      cls: 'bg-muted text-muted-foreground border-transparent',
    }
  }
  if (s === 'ultimate') {
    return {
      label: t(`plan.state.${entitlementStore.planLabel}`),
      cls: 'bg-primary/15 text-primary-text border-primary/30',
    }
  }
  if (s === 'community') {
    return {
      label: t('plan.state.community'),
      cls: 'bg-muted text-muted-foreground border-transparent',
    }
  }
  if (s === 'checking') {
    return {
      label: t('plan.state.checking'),
      cls: 'bg-muted text-muted-foreground border-transparent',
    }
  }
  return {
    label: t('plan.state.unknown'),
    cls: 'bg-muted text-muted-foreground border-transparent',
  }
})

const expiryText = computed(() => {
  if (entitlementStore.sessionExpired)
    return ''
  const expiresAt = entitlementStore.view?.ultimateExpiresAt
  if (!expiresAt || !entitlementStore.isUltimateActive)
    return ''
  return t('plan.section.expiresAt', {
    time: new Date(expiresAt).toLocaleString(),
  })
})

async function handleRefresh() {
  refreshing.value = true
  try {
    await entitlementStore.refreshEntitlement(true)
  }
  catch {
    toast.error(t('mobileAccount.storage'))
  }
  finally {
    refreshing.value = false
  }
}

async function runRecovery() {
  recovering.value = true
  try {
    await entitlementStore.attemptSessionRecovery()
  }
  catch {
    toast.error(t('mobileAccount.storage'))
  }
  finally {
    recovering.value = false
  }
}

function recoveryNeeded() {
  if (entitlementStore.sessionPhase === 'anonymous')
    return false
  return entitlementStore.sessionExpired || entitlementStore.hasEntitlementError
}

watch(open, (isOpen) => {
  if (isOpen && !signingOut.value && recoveryNeeded()) {
    void runRecovery()
  }
})

function openAccountPage(target: 'subscription' | 'account') {
  if (isMobile)
    return openAccount('manage')
  if (isOhos) {
    return target === 'subscription'
      ? openAccount('billing')
      : openOhosLink('account')
  }
  return openUrl(target === 'subscription'
    ? `${CONSOLE_BASE_URL}/subscribe`
    : CONSOLE_BASE_URL)
}

async function handleLogout() {
  if (signingOut.value || recovering.value)
    return
  signingOut.value = true
  open.value = false
  try {
    await entitlementStore.clearSessionState()
  }
  catch {
    toast.error(t('mobileAccount.storage'))
  }
  finally {
    signingOut.value = false
  }
}

// A dead signature renders blank — fall back and re-sign once per failed URL.
const avatarBroken = ref(false)
const avatarFailure = createAvatarFailureGuard()

const avatarRenderable = computed(() =>
  Boolean(accountStore.avatar)
  && isSafeAvatarUrl(accountStore.avatar, import.meta.env.DEV)
  && !avatarBroken.value,
)

const onAvatarError = () => {
  avatarBroken.value = true
  if (avatarFailure.recordFailed(accountStore.avatar))
    void refreshAvatar()
}

watch(() => accountStore.avatar, (url) => {
  if (avatarFailure.hasRecovered(url))
    avatarBroken.value = false
})
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <button
        class="ui-pressable mx-auto rounded-md flex h-8 w-8 cursor-pointer duration-150 items-center justify-center relative focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring motion-safe:transition-transform motion-safe:hover:scale-105"
        :title="accountStore.isLoggedIn ? accountStore.username || accountStore.email : t('plan.section.loginLink')"
      >
        <span
          v-if="accountStore.isLoggedIn"
          class="text-lg text-primary-foreground font-bold rounded-md bg-primary flex h-8 w-8 items-center justify-center overflow-hidden"
        >
          <img
            v-if="avatarRenderable"
            :src="accountStore.avatar"
            alt=""
            class="h-full w-full object-cover"
            @error="onAvatarError"
          >
          <DefaultAvatar
            v-else
            class="h-full w-full"
            :seed="accountStore.username || accountStore.email"
          />
        </span>
        <SignedOutAvatar v-else />
        <span
          v-if="!accountStore.isLoggedIn"
          class="rounded-full bg-destructive h-2 w-2 ring-2 ring-chrome bottom-0.5 right-0.5 absolute"
          :title="t('plan.section.notLoggedIn')"
        />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="right" align="start" class="p-2 w-64">
      <template v-if="accountStore.isLoggedIn">
        <div class="p-2">
          <p class="text-sm text-foreground font-semibold truncate">
            {{ accountStore.username || accountStore.email }}
          </p>
          <p v-if="accountStore.email && accountStore.username && accountStore.username !== accountStore.email" class="text-xs text-muted-foreground truncate">
            {{ accountStore.email }}
          </p>
          <span
            class="text-caption font-semibold mt-1.5 px-2 py-0.5 rounded-full inline-flex items-center"
            :class="planBadge.cls"
          >
            <Loader2
              v-if="recovering || entitlementStore.planState === 'checking'"
              class="mr-1 h-2.5 w-2.5 motion-safe:animate-spin"
            />
            {{ planBadge.label }}
          </span>
          <!-- The re-login instruction outranks any cached benefit copy: the
               session verdict is the only verified fact while degraded. -->
          <p v-if="entitlementStore.sessionExpired" class="text-caption text-amber-500 mt-1">
            {{ t('plan.section.sessionExpired') }}
          </p>
          <p v-else-if="expiryText" class="text-caption text-muted-foreground mt-1">
            {{ expiryText }}
          </p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          v-if="entitlementStore.sessionExpired"
          :disabled="recovering"
          @click="openLoginUrl()"
        >
          {{ t('plan.section.loginLink') }}
        </DropdownMenuItem>
        <DropdownMenuItem v-else-if="!isMobile" :disabled="recovering" @click="openAccountPage('subscription')">
          {{ t('plan.tab') }}
        </DropdownMenuItem>
        <DropdownMenuItem
          v-if="!recovering && !entitlementStore.sessionExpired && entitlementStore.hasEntitlementError"
          :disabled="signingOut"
          @click="runRecovery"
        >
          <RefreshCw class="mr-2" />
          {{ t('plan.section.refresh') }}
        </DropdownMenuItem>
        <DropdownMenuItem
          v-else-if="!entitlementStore.sessionExpired"
          :disabled="refreshing || recovering || signingOut"
          @click="handleRefresh"
        >
          <RefreshCw class="mr-2" :class="{ 'motion-safe:animate-spin': refreshing }" />
          {{ t('plan.section.refresh') }}
        </DropdownMenuItem>
        <DropdownMenuItem :disabled="recovering" @click="openAccountPage('account')">
          <Settings class="mr-2" />
          {{ t(isMobile || isOhos ? 'mobileAccount.manage' : 'plan.section.manage') }}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          class="text-destructive-text focus:text-destructive-text"
          :disabled="recovering || signingOut"
          :aria-busy="signingOut"
          @click="handleLogout"
        >
          <LogOut class="mr-2" />
          {{ t('plan.section.logout') }}
        </DropdownMenuItem>
      </template>
      <template v-else>
        <div class="p-2">
          <p class="text-sm text-foreground font-semibold">
            {{ t('plan.section.notLoggedIn') }}
          </p>
          <p v-if="!isMobile && !isOhos" class="text-caption text-muted-foreground mt-1">
            {{ t('plan.pricing') }}
          </p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem @click="openLoginUrl()">
          {{ t('mobileAccount.login') }}
        </DropdownMenuItem>
        <DropdownMenuItem @click="openRegisterUrl()">
          {{ t('mobileAccount.register') }}
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
