import { invoke } from '@tauri-apps/api/core'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'
import {
  ENTITLEMENT_RETRY_THROTTLE_MS,
  isSessionRejected,
} from '@/common/entitlement'
import { useAccountStore } from '@/store/accountStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { billingStatus } from './billingStatus'
import { waitForPcSession } from './ohosSession'
import { isMobile, isOhos } from './platform'

type Product = { sku: string, price: string, period: 'month' | 'year' }
type Action = 'products' | 'buy' | 'restore' | 'resume' | 'manage'
type Reply = {
  products?: Product[]
  terms?: Product['period'][]
  unavailable?: string
  state?: 'verified' | 'empty' | 'inactive' | 'cancelled' | 'managed'
}

const billingFailure = (action: Action, code: string) => {
  switch (code) {
    case 'storeSignIn':
    case 'storeAuthorization':
    case 'storeProduct':
    case 'storeRegion':
    case 'storeUnsupported':
    case 'storeNetwork':
    case 'storeBusy':
    case 'storeUnavailable':
    case 'price':
      return code
    case 'account_storage':
    case 'sessionUnavailable':
      return 'sessionUnavailable'
    case '4003':
    case 'blocked':
      return 'blocked'
    case '5110':
    case 'pending':
      return 'pending'
    default:
      return action === 'products'
        ? 'catalogFailed'
        : 'failed'
  }
}

export const useHuaweiBilling = defineStore('huaweiBilling', () => {
  const account = useAccountStore()
  const plan = useEntitlementStore()
  const products = ref<Product[]>([])
  const terms = ref<Product['period'][]>([])
  const pending = ref<Action>()
  const message = ref('')
  const failed = ref(false)
  const accountBusy = ref(false)
  const browsing = ref(false)
  let listening = false
  let retry: number | undefined
  let attempts = 0
  let lastResumeRefresh: { session: number, at: number } | undefined
  const awaitingRefresh = ref(false)
  const paidAccess = () => {
    const view = plan.view
    if (!view?.ultimateActive || view.lastError || view.cached || view.billing?.kind === 'trial')
      return false
    const until = view.paidExpiresAt === undefined
      ? view.cloudExpiresAt
      : view.paidExpiresAt
    return Date.parse(until ?? '') > Date.now()
  }
  const hasSubscription = computed(paidAccess)
  const confirming = computed(() => (awaitingRefresh.value || message.value === 'pending') && !hasSubscription.value)
  const status = computed(() => billingStatus(plan.view, Date.now(), confirming.value))
  const closeOffers = () => {
    browsing.value = false
    products.value = []
    terms.value = []
    if (!awaitingRefresh.value && message.value !== 'pending') {
      message.value = ''
      failed.value = false
    }
  }
  function reset() {
    attempts = 0
    awaitingRefresh.value = false
    message.value = ''
    closeOffers()
    lastResumeRefresh = undefined
    window.clearTimeout(retry)
  }
  // Native IAP and account requests do not depend on ArkWeb's network state.
  const foreground = () => {
    // Native foreground can follow a refund or renewal change outside the app.
    lastResumeRefresh = undefined
    void run('resume')
  }
  const resume = () => {
    if (document.visibilityState !== 'hidden' && navigator.onLine !== false)
      void run('resume')
  }
  async function run(action: Action, sku?: string) {
    if (!isOhos || accountBusy.value || pending.value || !account.isLoggedIn || !account.refreshToken)
      return
    if ((action === 'buy' || action === 'products') && paidAccess()) {
      products.value = []
      terms.value = []
      message.value = 'active'
      failed.value = false
      return
    }
    if ((action === 'buy' || action === 'products')
      && (confirming.value || (plan.view && billingStatus(plan.view).action !== 'plans'))) {
      return
    }
    if (action === 'buy' && !products.value.some(p => p.sku === sku))
      return
    const revision = account.sessionRevision
    const handle = account.refreshToken
    const owner = account.userId
    if (!isMobile && !owner)
      return
    const valid = () => account.sessionRevision === revision && account.userId === owner
      && !!account.refreshToken && (!isMobile || account.refreshToken === handle)
    const initialView = plan.view
    const refreshExisting = async () => {
      // Sign-in may already have fetched the plan while the store checked unfinished orders.
      if (initialView !== plan.view && plan.view && !plan.view.cached && !plan.view.lastError)
        return
      if (!plan.view && message.value !== 'active')
        return
      await plan.refreshEntitlement(true)
      if (!valid())
        return
      if (paidAccess() && (awaitingRefresh.value || message.value === 'pending')) {
        awaitingRefresh.value = false
        message.value = 'active'
        failed.value = false
        attempts = 0
        window.clearTimeout(retry)
      }
      else if (!paidAccess() && message.value === 'active') {
        message.value = ''
      }
    }
    pending.value = action
    if (action === 'products')
      browsing.value = true
    if (action !== 'resume') {
      failed.value = false
      message.value = ''
      products.value = []
      terms.value = []
    }
    try {
      if (!isMobile) {
        await waitForPcSession()
        if (!valid())
          return
      }
      const reply = await invoke<Reply>('huawei_billing', {
        ...(isMobile
          ? { handle }
          : { owner }),
        request: action === 'buy'
          ? { action, sku }
          : { action },
      })
      if (!valid())
        return
      if (action === 'products') {
        if (!browsing.value || (plan.view && billingStatus(plan.view).action !== 'plans'))
          return
        if (reply.unavailable) {
          terms.value = reply.terms ?? []
          message.value = billingFailure(action, reply.unavailable)
          failed.value = true
          return
        }
        products.value = reply.products ?? []
        if (!products.value.length) {
          await plan.refreshEntitlement(true)
          if (valid()) {
            message.value = paidAccess()
              ? 'active'
              : 'blocked'
          }
        }
        return
      }
      if (reply.state === 'cancelled') {
        message.value = 'cancelled'
        return
      }
      if (reply.state === 'empty' && action === 'resume' && !awaitingRefresh.value) {
        const now = Date.now()
        const throttled = lastResumeRefresh?.session === revision
          && now - lastResumeRefresh.at < ENTITLEMENT_RETRY_THROTTLE_MS
        if (!throttled && (plan.view || message.value === 'active')) {
          lastResumeRefresh = { session: revision, at: now }
          await refreshExisting()
        }
        return
      }
      products.value = []
      terms.value = []
      // The server may have finished delivery before the next unfinished-order check.
      if (reply.state === 'verified')
        awaitingRefresh.value = true
      await plan.refreshEntitlement(true)
      if (!valid())
        return
      if (awaitingRefresh.value && !paidAccess())
        throw new Error('pending')
      awaitingRefresh.value = false
      if (reply.state !== 'managed') {
        failed.value = false
        message.value = paidAccess()
          ? 'active'
          : reply.state === 'empty'
            ? 'empty'
            : 'inactive'
      }
      attempts = 0
      window.clearTimeout(retry)
    }
    catch (error) {
      if (!valid())
        return
      const code = error instanceof Error
        ? error.message
        : String(error)
      if (isSessionRejected(error)) {
        await plan.handleSessionLoss()
        return
      }
      if (action === 'resume' && !['pending', '5110'].includes(code) && !(awaitingRefresh.value && code === 'network')) {
        await refreshExisting().catch(() => {})
        return
      }
      if (action === 'buy' && ['network', 'pending'].includes(code))
        awaitingRefresh.value = true
      products.value = []
      terms.value = []
      message.value = awaitingRefresh.value && code === 'network'
        ? 'pending'
        : billingFailure(action, code)
      failed.value = message.value !== 'pending'
      if (message.value === 'pending' && attempts++ < 3) {
        window.clearTimeout(retry)
        retry = window.setTimeout(resume, 15000 * attempts)
      }
    }
    finally {
      pending.value = undefined
      if (!valid() && listening)
        resume()
    }
  }
  watch(() => account.sessionRevision, reset, { flush: 'sync' })
  watch(() => status.value.action, (action) => {
    if (action !== 'plans' && browsing.value)
      closeOffers()
  })
  watch(() => account.refreshToken, (lease, previous) => {
    if (listening && lease && (isMobile || !previous))
      resume()
  })
  function listen() {
    if (listening || !isOhos)
      return
    listening = true
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('sqlkit-foreground', foreground)
    window.addEventListener('online', resume)
    window.addEventListener('focus', resume)
    resume()
  }
  onScopeDispose(() => {
    listening = false
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('sqlkit-foreground', foreground)
    window.removeEventListener('online', resume)
    window.removeEventListener('focus', resume)
    window.clearTimeout(retry)
  })
  return {
    browsing,
    status,
    closeOffers,
    accountBusy,
    hasSubscription,
    products,
    terms,
    pending,
    message,
    failed,
    run,
    listen,
  }
})
