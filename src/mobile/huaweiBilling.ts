import { invoke } from '@tauri-apps/api/core'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { isSessionRejected } from '@/common/entitlement'
import { useAccountStore } from '@/store/accountStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { waitForPcSession } from './ohosSession'
import { isMobile, isOhos } from './platform'

type Product = { sku: string, price: string, period: 'month' | 'year' }
type Action = 'products' | 'buy' | 'restore' | 'resume' | 'manage'
type Reply = { products?: Product[], state?: 'verified' | 'empty' | 'inactive' | 'cancelled' | 'managed' }

export const useHuaweiBilling = defineStore('huaweiBilling', () => {
  const account = useAccountStore()
  const plan = useEntitlementStore()
  const products = ref<Product[]>([])
  const pending = ref<Action>()
  const message = ref('')
  const failed = ref(false)
  const accountBusy = ref(false)
  let listening = false
  let retry: number | undefined
  let attempts = 0
  let awaitingRefresh = false
  const onlineAccess = () => !!plan.view?.ultimateActive && !plan.view.lastError && !plan.view.cached
    && Date.parse(plan.view.cloudExpiresAt ?? '') > Date.now()
  const hasSubscription = computed(onlineAccess)
  function reset() {
    products.value = []
    message.value = ''
    failed.value = false
    attempts = 0
    awaitingRefresh = false
    window.clearTimeout(retry)
  }
  // Native IAP and account requests do not depend on ArkWeb's network state.
  const foreground = () => {
    void run('resume')
  }
  const resume = () => {
    if (document.visibilityState !== 'hidden' && navigator.onLine !== false)
      void run('resume')
  }
  async function run(action: Action, sku?: string) {
    if (!isOhos || accountBusy.value || pending.value || !account.isLoggedIn || !account.refreshToken)
      return
    if ((action === 'buy' || action === 'products') && onlineAccess()) {
      products.value = []
      message.value = 'active'
      failed.value = false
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
    const refreshExisting = async () => {
      if (!plan.view?.cloudExpiresAt && !plan.view?.versionLocked && message.value !== 'active')
        return
      await plan.refreshEntitlement(true)
      if (valid() && !onlineAccess() && message.value === 'active')
        message.value = ''
    }
    pending.value = action
    if (action !== 'resume') {
      failed.value = false
      message.value = ''
      products.value = []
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
        products.value = reply.products ?? []
        if (!products.value.length) {
          await plan.refreshEntitlement(true)
          if (valid()) {
            message.value = onlineAccess()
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
      if (reply.state === 'empty' && action === 'resume' && !awaitingRefresh) {
        // Refunds and renewals can change an existing entitlement without an unfinished order.
        await refreshExisting()
        return
      }
      products.value = []
      // The server may have finished delivery before the next unfinished-order check.
      if (reply.state === 'verified')
        awaitingRefresh = true
      await plan.refreshEntitlement(true)
      if (!valid())
        return
      if (awaitingRefresh && !onlineAccess())
        throw new Error('pending')
      awaitingRefresh = false
      if (reply.state !== 'managed') {
        failed.value = false
        message.value = onlineAccess()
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
      if (action === 'resume' && !['pending', '5110'].includes(code) && !(awaitingRefresh && code === 'network')) {
        if (!awaitingRefresh)
          await refreshExisting().catch(() => {})
        return
      }
      if (action === 'buy' && ['network', 'pending'].includes(code))
        awaitingRefresh = true
      products.value = []
      message.value = code === 'price'
        ? 'price'
        : code === '5110' || code === 'pending' || (awaitingRefresh && code === 'network')
          ? 'pending'
          : code === 'blocked' || code === '4003'
            ? 'blocked'
            : 'failed'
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
    accountBusy,
    hasSubscription,
    products,
    pending,
    message,
    failed,
    run,
    listen,
  }
})
