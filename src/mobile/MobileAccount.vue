<script setup lang="ts">
import type { AccountPage, AuthResult, MobileProviders } from './account'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { LegalLinks } from '@/components/legal'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { toast } from '@/composables/useNotifications'
import { useAccountStore } from '@/store/accountStore'
import { useDeviceStore } from '@/store/deviceStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { accountRequest, accountBusy as busy, accountPage as page } from './account'
import AccountSecurity from './AccountSecurity.vue'
import { useHuaweiBilling } from './huaweiBilling'
import HuaweiBilling from './HuaweiBilling.vue'
import { clearPcSession } from './ohosSession'
import { isMobile, isOhos } from './platform'
import VerifyAccount from './VerifyAccount.vue'

const { t } = useI18n()
const account = useAccountStore()
const plan = useEntitlementStore()
const billing = useHuaweiBilling()
const device = useDeviceStore()
const email = ref('')
const password = ref('')
const code = ref('')
const consent = ref(false)
const byCode = ref(false)
let mounted = true
let providerRequest = 0
const verifying = ref(false)
const message = ref('')
const error = ref('')
// The mail endpoint limits the caller across recipients.
const cooldown = ref(0)
const providers = ref<MobileProviders>({ apple: false, google: false })
const pending = ref<{ confirmation: string, model: string, deviceClass: 'phone' | 'tablet' }>()
const registration = ref('')
// Keep the outgoing view mounted until Radix finishes the mobile exit animation.
const displayPage = computed<AccountPage | null>(previous => page.value ?? (isMobile
  ? previous ?? null
  : null))
const guest = computed(() => displayPage.value === 'login' || displayPage.value === 'register')
const signUp = computed(() => displayPage.value === 'register')
const accountForm = ref<HTMLFormElement>()
watch([page, byCode], ([next], [previous]) => {
  if (!isMobile || !previous || !next || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    return
  accountForm.value?.animate?.([
    { opacity: 0 },
    { opacity: 1 },
  ], { duration: 150, easing: 'ease-out' })
}, { flush: 'post' })
const needsCode = computed(() => signUp.value || byCode.value)
const locked = computed(() => verifying.value || busy.value)
let interval: number | undefined
const label = (key: string) => t(`mobileAccount.${key}`)

const clear = () => {
  message.value = ''
  error.value = ''
  password.value = ''
  consent.value = false
  code.value = ''
  verifying.value = false
  byCode.value = false
}

watch(email, () => {
  code.value = ''
  error.value = ''
  message.value = ''
}, { flush: 'sync' })

const refreshProviders = async () => {
  const request = ++providerRequest
  try {
    const result = await accountRequest<MobileProviders>('providers')
    if (mounted && request === providerRequest && result)
      providers.value = result
  }
  catch {
    // Provider discovery can be retried from account settings.
  }
}

let returnToBilling = false
watch(() => account.isLoggedIn, (loggedIn) => {
  if (!loggedIn && page.value === 'billing')
    page.value = null
})
watch(page, (next, old) => {
  clear()
  if (next !== 'replace')
    pending.value = undefined
  if (next !== 'consent')
    registration.value = ''
  if (!next)
    email.value = ''
  if (!next)
    returnToBilling = false
  if ((next === 'manage' || next === 'billing') && !account.isLoggedIn) {
    returnToBilling = next === 'billing'
    page.value = 'login'
    return
  }
  if (next && (!old || (next === 'login' && old === 'manage'))) {
    providers.value = { apple: false, google: false }
    email.value = account.email.includes('@') && !account.email.includes('*')
      ? account.email
      : ''
    if (!isOhos)
      void refreshProviders()
  }
}, { flush: 'sync' })

const navigate = (next: AccountPage | null) => {
  if (busy.value)
    return
  if (page.value === 'replace' || page.value === 'consent')
    void accountRequest('cancel').catch(() => {})
  page.value = next
}

const security = ref<InstanceType<typeof AccountSecurity>>()
const mobileBack = () => {
  if (verifying.value) {
    verifying.value = false
    return true
  }
  if (page.value === 'manage')
    return security.value?.backToParent() ?? false
  if (page.value === 'reset' || page.value === 'consent' || page.value === 'replace') {
    navigate('login')
    return true
  }
  return false
}
const showError = (e: unknown) => {
  const reason = e instanceof Error
    ? e.message
    : String(e)
  if (reason.includes('SESSION_REJECTED'))
    return label('expired')
  if (reason === '429' || reason === '4290')
    return label('slow')
  if (reason === '4291' || reason === '4292')
    return label('verifyError')
  if (reason === '5044')
    return label('signOutDevice')
  if (reason === '5041')
    return label('modelError')
  if (reason === '5043')
    return label('expired')
  if (reason === '4012' || reason === '4013')
    return label('conflict')
  if (reason === '4014')
    return label('needPassword')
  if (reason === 'network')
    return label('network')
  if (reason === 'account_storage')
    return label('storage')
  return label('failed')
}

const run = async (task: () => Promise<void>) => {
  if (busy.value)
    return
  busy.value = true
  message.value = ''
  error.value = ''
  try {
    await task()
  }
  catch (e) {
    if (String(e) !== 'cancelled')
      error.value = showError(e)
  }
  finally {
    if (mounted)
      busy.value = false
  }
}

const sendCode = () => run(async () => {
  if (cooldown.value)
    return
  await accountRequest('code', {
    email: email.value.trim(),
    register: signUp.value,
  })
  if (!mounted)
    return
  cooldown.value = 60
  message.value = label('sent')
  window.clearInterval(interval)
  interval = window.setInterval(() => {
    if (--cooldown.value <= 0)
      window.clearInterval(interval)
  }, 1000)
})

const accept = async (result: AuthResult) => {
  if ('confirmation' in result) {
    pending.value = result
    page.value = 'replace'
    return
  }
  if ('registration' in result) {
    registration.value = result.registration
    page.value = 'consent'
    return
  }
  if (!result.handle || !result.accountId)
    throw new Error()
  password.value = ''
  code.value = ''
  if (isOhos && !isMobile && !('refreshToken' in result && result.refreshToken) && !('limitInfo' in result))
    throw new Error()
  if (isOhos && !isMobile && 'limitInfo' in result)
    await clearPcSession()
  plan.view = null
  plan.sessionRejections = 0
  device.$reset()
  await plan.clearCachedEntitlement()
  const resumeBilling = returnToBilling
  page.value = null
  if ('limitInfo' in result) {
    account.clearAuth()
    device.pendingLogin = result
    device.limitInfo = result.limitInfo
    device.showReplaceDialog = true
    return
  }
  const username = 'username' in result
    ? result.username
    : undefined
  account.setAuth(result.handle, username || result.email, result.email, result.accountId)
  account.setRefreshToken('refreshToken' in result
    ? result.refreshToken
    : result.handle)
  if (resumeBilling)
    page.value = 'billing'
  void plan.refreshEntitlement(true).catch(() => toast.error(label('storage')))
}

const verifyEmail = (verification: string) => {
  if (!verifying.value)
    return
  verifying.value = false
  const fields = {
    email: email.value.trim(),
    verification,
  }
  void run(async () => {
    if (signUp.value) {
      await accept(await accountRequest<AuthResult>('register', {
        ...fields,
        password: password.value,
        code: code.value,
        consent: consent.value,
      }))
    }
    else if (byCode.value) {
      await accept(await accountRequest<AuthResult>('loginCode', { ...fields, code: code.value }))
    }
    else {
      await accept(await accountRequest<AuthResult>('login', { ...fields, password: password.value }))
    }
  })
}

const signIn = (provider: 'apple' | 'google') => run(async () => {
  await accept(await accountRequest<AuthResult>('provider', { provider }))
})
const submit = () => {
  if (locked.value)
    return
  if (guest.value) {
    error.value = ''
    message.value = ''
    verifying.value = true
    return
  }
  void run(async () => {
    if (page.value === 'reset') {
      await accountRequest('reset', {
        email: email.value.trim(),
      })
      page.value = 'login'
      message.value = label('resetSent')
    }
    else if (page.value === 'replace' && pending.value) {
      await accept(await accountRequest<AuthResult>('confirm', { confirmation: pending.value.confirmation }))
    }
    else if (page.value === 'consent') {
      await accept(await accountRequest<AuthResult>('consent', { registration: registration.value, consent: consent.value }))
    }
  })
}
const signedOut = (info: string) => {
  page.value = 'login'
  email.value = ''
  message.value = info
}
const toggleMethod = () => {
  byCode.value = !byCode.value
  password.value = ''
  code.value = ''
  error.value = ''
  message.value = ''
}
onBeforeUnmount(() => {
  mounted = false
  busy.value = false
  window.clearInterval(interval)
  clear()
})
</script>

<template>
  <Dialog :open="Boolean(page)" @update:open="value => !value && navigate(null)">
    <DialogContent
      v-if="displayPage"
      mobile="page"
      :mobile-back="mobileBack"
      :dirty="security?.hasDraft || (signUp && !verifying && !!(email || code || password || consent))"
      class="account-sheet p-5 rounded-xl gap-3" :class="[{ pc: isOhos && !isMobile }, displayPage === 'manage' ? 'max-w-[440px]' : 'max-w-[400px]']" :show-close="!busy && !(displayPage === 'billing' && !!billing.pending)"
    >
      <DialogTitle v-if="displayPage !== 'manage'" class="text-base font-semibold pr-7">
        {{ displayPage === 'billing' ? t('plan.tab') : label(guest ? 'manage' : displayPage) }}
      </DialogTitle>
      <AccountSecurity v-if="displayPage === 'manage'" ref="security" v-model:busy="busy" :providers="providers" @refresh-providers="refreshProviders" @dismiss="page = null" @signed-out="signedOut" />
      <template v-else-if="displayPage === 'billing'">
        <p class="text-sm text-muted-foreground break-all">
          {{ account.email || account.username }}
        </p>
        <HuaweiBilling v-if="account.refreshToken" />
        <p v-else role="alert" class="text-sm text-destructive-text">
          {{ t('plan.section.deviceActivationFailed') }}
        </p>
      </template>
      <form v-else ref="accountForm" class="gap-3 grid" @submit.prevent="submit">
        <div v-if="guest" class="p-1 rounded-lg bg-muted grid grid-cols-2">
          <button
            v-for="mode in (['login', 'register'] as const)" :key="mode" type="button" :disabled="locked"
            class="font-medium rounded-md" :class="displayPage === mode ? 'bg-background shadow-sm' : 'text-muted-foreground'"
            :aria-pressed="displayPage === mode" @click="navigate(mode)"
          >
            {{ label(mode) }}
          </button>
        </div>
        <label v-if="guest || displayPage === 'reset'" class="gap-1.5 grid">
          {{ label('email') }}
          <Input v-model="email" type="email" inputmode="email" name="email" autocomplete="username" required :disabled="locked" autocorrect="off" :spellcheck="false" />
        </label>
        <div v-if="guest && needsCode" class="flex gap-2 items-end">
          <label class="flex-1 gap-1.5 grid min-w-0">{{ label('code') }}
            <Input v-model="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required :disabled="locked" />
          </label>
          <Button type="button" variant="outline" :disabled="locked || !!cooldown || !/^\S+@\S+\.\S+$/.test(email.trim())" @click="sendCode">
            {{ cooldown ? `${cooldown} s` : label('send') }}
          </Button>
        </div>
        <label v-if="guest && !byCode" class="gap-1.5 grid">
          {{ label('password') }}
          <Input v-model="password" name="password" type="password" :autocomplete="signUp ? 'new-password' : 'current-password'" :minlength="signUp ? 8 : 1" maxlength="1024" required :disabled="locked" />
          <span v-if="signUp" class="text-xs text-muted-foreground">{{ label('minimum') }}</span>
        </label>
        <p v-if="displayPage === 'replace' && pending">
          {{ t('mobileAccount.replaceHint', { model: pending.model }) }}
        </p>
        <label v-if="signUp || displayPage === 'consent'" class="flex gap-2 items-center">
          <input v-model="consent" type="checkbox" class="shrink-0 h-5 w-5" required :disabled="locked">
          {{ label('agree') }}
        </label>
        <div v-if="verifying" role="status" class="gap-1 grid">
          {{ label('verify') }}
          <VerifyAccount :register="signUp" @verified="verifyEmail" @failed="verifying = false; error = label('verifyError')" />
        </div>
        <p v-if="message" role="status" class="text-muted-foreground">
          {{ message }}
        </p>
        <Button
          v-if="!verifying" class="w-full" type="submit"
          :disabled="busy || ((signUp || displayPage === 'consent') && !consent)"
        >
          {{ busy ? label('wait') : label(displayPage === 'reset' ? 'sendReset' : displayPage) }}
        </Button>
        <Button v-else type="button" variant="outline" @click="verifying = false">
          {{ label('cancel') }}
        </Button>
        <div v-if="displayPage === 'login'" class="flex flex-wrap gap-x-3 justify-between">
          <button type="button" class="text-primary-text underline" :disabled="locked" @click="toggleMethod">
            {{ label(byCode ? 'usePassword' : 'useCode') }}
          </button>
          <button type="button" class="text-primary-text underline" :disabled="locked" @click="navigate('reset')">
            {{ label('reset') }}
          </button>
        </div>
        <template v-if="guest && !locked">
          <button v-if="providers.apple" class="text-white font-medium rounded-lg bg-black dark:text-black dark:bg-white" type="button" @click="signIn('apple')">
            {{ label('apple') }}
          </button>
          <button v-if="providers.google" class="font-medium border border-border rounded-lg" type="button" @click="signIn('google')">
            {{ label('google') }}
          </button>
        </template>
        <Button v-if="!guest" type="button" variant="outline" :disabled="busy" @click="navigate('login')">
          {{ label('cancel') }}
        </Button>
      </form>
      <p v-if="error" role="alert" class="text-destructive-text">
        {{ error }}
      </p>
      <LegalLinks v-if="page !== 'billing' && page !== 'manage'" :disabled="locked" />
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.account-sheet { max-height: calc(100dvh - 32px); overflow-y: auto; overscroll-behavior: contain; }
.account-sheet.pc button { min-height: 32px; }
.account-sheet:not(.pc) input:not([type='checkbox']), .account-sheet:not(.pc) button {
  min-height: 44px;
  touch-action: manipulation;
}
.account-sheet label { font-weight: 500; }
.account-sheet input[type='checkbox'] { accent-color: var(--primary); }
</style>
