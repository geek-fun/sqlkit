<script setup lang="ts">
import type { AccountPage, AuthResult, MobileProviders } from './account'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { toast } from '@/composables/useNotifications'
import { useAccountStore } from '@/store/accountStore'
import { useDeviceStore } from '@/store/deviceStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { accountRequest, accountBusy as busy, accountPage as page } from './account'
import AccountSecurity from './AccountSecurity.vue'
import VerifyAccount from './VerifyAccount.vue'

const { t } = useI18n()
const account = useAccountStore()
const plan = useEntitlementStore()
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
const cooldown = ref(0)
const providers = ref<MobileProviders>({ apple: false, google: false })
const pending = ref<{ confirmation: string, model: string, deviceClass: 'phone' | 'tablet' }>()
const registration = ref('')
const guest = computed(() => page.value === 'login' || page.value === 'register')
const signUp = computed(() => page.value === 'register')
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

watch(page, (next, old) => {
  clear()
  if (next !== 'replace')
    pending.value = undefined
  if (next !== 'consent')
    registration.value = ''
  if (!next)
    email.value = ''
  if (next === 'manage' && !account.isLoggedIn) {
    page.value = 'login'
    return
  }
  if (next && (!old || (next === 'login' && old === 'manage'))) {
    providers.value = { apple: false, google: false }
    email.value = account.email.includes('@') && !account.email.includes('*')
      ? account.email
      : ''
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

const showError = (e: unknown) => {
  const reason = String(e)
  if (reason.includes('SESSION_REJECTED'))
    return label('expired')
  if (reason === '429' || reason === '4291' || reason === '4292') {
    return label(reason === '429'
      ? 'slow'
      : 'verifyError')
  }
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
  plan.view = null
  plan.sessionRejections = 0
  device.$reset()
  account.setAuth(result.handle, result.email, result.email, result.accountId)
  account.setRefreshToken(result.handle)
  await plan.clearCachedEntitlement()
  page.value = null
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
const legal = (document: 'terms' | 'privacy') => run(async () => {
  await accountRequest('legal', { document })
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
    <DialogContent v-if="page" class="account-sheet p-5 rounded-xl gap-3" :class="page === 'manage' ? 'max-w-[440px]' : 'max-w-[400px]'" :show-close="!busy">
      <DialogTitle v-if="page !== 'manage'" class="text-base font-semibold pr-7">
        {{ label(guest ? 'manage' : page) }}
      </DialogTitle>
      <AccountSecurity v-if="page === 'manage'" v-model:busy="busy" :providers="providers" @refresh-providers="refreshProviders" @dismiss="page = null" @signed-out="signedOut" />
      <form v-else class="gap-3 grid" @submit.prevent="submit">
        <div v-if="guest" class="p-1 rounded-lg bg-muted grid grid-cols-2">
          <button
            v-for="mode in (['login', 'register'] as const)" :key="mode" type="button" :disabled="locked"
            class="font-medium rounded-md" :class="page === mode ? 'bg-background shadow-sm' : 'text-muted-foreground'"
            :aria-pressed="page === mode" @click="navigate(mode)"
          >
            {{ label(mode) }}
          </button>
        </div>
        <label v-if="guest || page === 'reset'" class="gap-1.5 grid">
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
        <p v-if="page === 'replace' && pending">
          {{ t('mobileAccount.replaceHint', { model: pending.model }) }}
        </p>
        <label v-if="signUp || page === 'consent'" class="flex gap-2 items-center">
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
          :disabled="busy || ((signUp || page === 'consent') && !consent)"
        >
          {{ busy ? label('wait') : label(page === 'reset' ? 'sendReset' : page) }}
        </Button>
        <Button v-else type="button" variant="outline" @click="verifying = false">
          {{ label('cancel') }}
        </Button>
        <div v-if="page === 'login'" class="flex flex-wrap gap-x-3 justify-between">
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
      <div class="text-xs text-muted-foreground flex flex-wrap gap-x-4 justify-center">
        <button type="button" class="underline" :disabled="locked" @click="legal('terms')">
          {{ label('terms') }}
        </button>
        <button type="button" class="underline" :disabled="locked" @click="legal('privacy')">
          {{ label('privacy') }}
        </button>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.account-sheet { max-height: calc(100dvh - 32px); overflow-y: auto; overscroll-behavior: contain; }
.account-sheet input:not([type='checkbox']), .account-sheet button {
  min-height: 44px;
  touch-action: manipulation;
}
.account-sheet label { font-weight: 500; }
.account-sheet input[type='checkbox'] { accent-color: var(--primary); }
</style>
