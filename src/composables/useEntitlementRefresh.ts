import { onScopeDispose, shallowRef, watch } from 'vue'
import {
  ENTITLEMENT_EXPIRY_RETRY_DELAYS_MS,
  ENTITLEMENT_RETRY_THROTTLE_MS,
  isEntitlementViewStale,
  MAX_ENTITLEMENT_TIMER_MS,
  nearestEntitlementDeadline,
} from '@/common'
import { useAccountStore } from '@/store/accountStore'
import { useEntitlementStore } from '@/store/entitlementStore'

type Cutoff = {
  session: number
  at: number
  kind: 'cloud' | 'ultimate'
}

type LastCheck = {
  session: number
  at: number
  expired: boolean
}

const parseMs = (value: string | null | undefined): number | null => {
  if (!value)
    return null
  const ms = Date.parse(value)
  return Number.isFinite(ms)
    ? ms
    : null
}

const activeCutoffKind = (
  view: ReturnType<typeof useEntitlementStore>['view'],
  deadline: number,
): 'cloud' | 'ultimate' => {
  const cloudEnd = view?.cloudActive !== false
    ? parseMs(view?.cloudExpiresAt)
    : null
  return cloudEnd !== null && cloudEnd === deadline
    ? 'cloud'
    : 'ultimate'
}

export const useEntitlementRefresh = () => {
  const accountStore = useAccountStore()
  const entitlementStore = useEntitlementStore()
  const visible = shallowRef(typeof document === 'undefined' || document.visibilityState === 'visible')
  const cutoff = shallowRef<Cutoff | undefined>(undefined)

  let disposed = false
  let inFlight: Promise<void> | null = null
  let lastCheck: LastCheck | undefined

  const isCurrentSession = (session: number): boolean =>
    !disposed && accountStore.isLoggedIn && accountStore.sessionRevision === session

  const runRefresh = async (session: number, expired: boolean): Promise<boolean> => {
    if (!isCurrentSession(session))
      return false
    if (inFlight) {
      await inFlight
      return isCurrentSession(session)
    }
    const now = Date.now()
    lastCheck = { session, at: now, expired }
    const task = (async () => {
      try {
        await entitlementStore.refreshEntitlement(true)
      }
      catch {
        // Store preserves offline cache or surfaces unknown state.
      }
    })()
    inFlight = task
    try {
      await task
    }
    finally {
      if (inFlight === task)
        inFlight = null
    }
    return isCurrentSession(session)
  }

  const refreshIfStaleOnForeground = () => {
    if (disposed || !visible.value || !accountStore.isLoggedIn)
      return
    if (typeof navigator !== 'undefined' && navigator.onLine === false)
      return
    const session = accountStore.sessionRevision
    const view = entitlementStore.view
    const now = Date.now()
    if (!isEntitlementViewStale(view, now))
      return
    const expired = Boolean(
      (view?.cloudActive && view.cloudExpiresAt && Date.parse(view.cloudExpiresAt) <= now)
      || (view?.ultimateActive && view.ultimateExpiresAt && Date.parse(view.ultimateExpiresAt) <= now),
    )
    if (
      lastCheck?.session === session
      && now - lastCheck.at < ENTITLEMENT_RETRY_THROTTLE_MS
      && (!expired || lastCheck.expired)
    ) {
      return
    }
    void runRefresh(session, expired)
  }

  watch(
    [
      () => (accountStore.isLoggedIn ? accountStore.sessionRevision : null),
      () => nearestEntitlementDeadline(entitlementStore.view),
    ],
    ([session, deadline]) => {
      const now = Date.now()
      const current = cutoff.value
      if (session === null) {
        cutoff.value = undefined
        return
      }
      if (current && current.session !== session) {
        cutoff.value = deadline !== null && deadline > now
          ? {
              session,
              at: deadline,
              kind: activeCutoffKind(entitlementStore.view, deadline),
            }
          : undefined
        return
      }
      if (current && current.at <= now) {
        // Keep the expired cutoff active across bounded retries unless that exact benefit renewed.
        const view = entitlementStore.view
        const targetEnd = current.kind === 'cloud'
          ? parseMs(view?.cloudExpiresAt)
          : parseMs(view?.ultimateExpiresAt)
        if (view && !view.cached && !view.lastError && targetEnd !== null && targetEnd > current.at && deadline !== null && deadline > now) {
          cutoff.value = {
            session,
            at: deadline,
            kind: activeCutoffKind(view, deadline),
          }
        }
        return
      }
      if (deadline !== null && deadline > now) {
        cutoff.value = {
          session,
          at: deadline,
          kind: activeCutoffKind(entitlementStore.view, deadline),
        }
        return
      }
      if (current && current.at > now)
        cutoff.value = undefined
    },
    { immediate: true },
  )

  watch(
    [cutoff, visible],
    ([term, isVisible], _, onCleanup) => {
      if (!term || !isVisible || disposed)
        return
      const { session, at: end, kind } = term
      let timer: ReturnType<typeof setTimeout> | undefined
      let cancelled = false

      const check = async (attempt = 0) => {
        if (cancelled || !isCurrentSession(session))
          return
        const remaining = end - Date.now()
        if (remaining > 0) {
          timer = setTimeout(() => {
            void check(0)
          }, Math.min(remaining, MAX_ENTITLEMENT_TIMER_MS))
          return
        }
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden')
          return
        if (
          !(
            lastCheck?.session === session
            && lastCheck.at >= end
            && Date.now() - lastCheck.at < ENTITLEMENT_RETRY_THROTTLE_MS
          )
        ) {
          const stillValid = await runRefresh(session, true)
          if (cancelled || !stillValid)
            return
        }
        const freshView = entitlementStore.view
        const renewedEnd = kind === 'cloud'
          ? parseMs(freshView?.cloudExpiresAt)
          : parseMs(freshView?.ultimateExpiresAt)
        if (freshView && !freshView.cached && !freshView.lastError && renewedEnd !== null && renewedEnd > end) {
          const nextDeadline = nearestEntitlementDeadline(freshView)
          cutoff.value = nextDeadline !== null && nextDeadline > Date.now()
            ? {
                session,
                at: nextDeadline,
                kind: activeCutoffKind(freshView, nextDeadline),
              }
            : undefined
          return
        }
        const delay = ENTITLEMENT_EXPIRY_RETRY_DELAYS_MS[attempt]
        if (delay !== undefined) {
          timer = setTimeout(() => {
            void check(attempt + 1)
          }, delay)
        }
        else if (cutoff.value?.session === session && cutoff.value.at === end) {
          const fallback = nearestEntitlementDeadline(entitlementStore.view)
          cutoff.value = fallback !== null && fallback > Date.now()
            ? {
                session,
                at: fallback,
                kind: activeCutoffKind(entitlementStore.view, fallback),
              }
            : undefined
        }
      }

      void check(0)
      onCleanup(() => {
        cancelled = true
        if (timer !== undefined)
          clearTimeout(timer)
      })
    },
    { immediate: true },
  )

  const handleVisibility = () => {
    const isNowVisible = typeof document === 'undefined' || document.visibilityState === 'visible'
    visible.value = isNowVisible
    if (isNowVisible)
      refreshIfStaleOnForeground()
  }

  const handleForegroundEvent = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      visible.value = true
      refreshIfStaleOnForeground()
    }
  }

  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', handleVisibility)
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleForegroundEvent)
    window.addEventListener('online', handleForegroundEvent)
  }

  const dispose = () => {
    disposed = true
    cutoff.value = undefined
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', handleVisibility)
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', handleForegroundEvent)
      window.removeEventListener('online', handleForegroundEvent)
    }
  }

  onScopeDispose(dispose)

  return { dispose }
}
