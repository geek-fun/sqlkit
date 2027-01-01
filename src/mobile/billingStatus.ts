import type { EntitlementView } from '@/common'

type Status = {
  title: 'checking' | 'community' | 'trial' | 'ultimate' | 'localOnly' | 'unknown' | 'lifetime' | 'ended' | 'pending'
  detail?: 'trialEnds' | 'trialCloudEnds' | 'renews' | 'stops' | 'unconfirmed' | 'noSubscription' | 'retained'
  until?: string | null
  action?: 'manage' | 'plans' | 'refresh' | 'otherStore' | 'recover'
}

export const billingStatus = (view: EntitlementView | null, now = Date.now(), pending = false): Status => {
  if (pending)
    return { title: 'pending', action: 'recover' }
  if (!view)
    return { title: 'checking' }
  const info = view.billing
  const unavailable: Status = { title: 'unknown', detail: 'unconfirmed', action: 'refresh' }
  if (view.lastError || view.cached || view.sessionPhase === 'expired' || info?.kind === 'unknown')
    return unavailable
  if (info?.kind === 'pending')
    return { title: 'pending', action: 'recover' }
  if (info?.kind === 'lifetime')
    return { title: 'lifetime' }
  if (info?.kind === 'subscription' || info?.kind === 'trial') {
    if (!view.ultimateActive || (info.until && !(Date.parse(info.until) > now)))
      return unavailable
    if (info.kind === 'trial') {
      return {
        title: 'trial',
        detail: Date.parse(view.cloudExpiresAt ?? '') >= Date.parse(info.until)
          ? 'trialCloudEnds'
          : 'trialEnds',
        until: info.until,
        action: 'plans',
      }
    }
    return {
      title: info.trial ? 'trial' : 'ultimate',
      detail: info.renews == null
        ? 'unconfirmed'
        : info.renews ? 'renews' : 'stops',
      until: info.until,
      action: info.huawei ? 'manage' : 'otherStore',
    }
  }
  if (view.ultimateActive || Date.parse(view.cloudExpiresAt ?? '') > now) {
    return {
      title: 'ultimate',
      detail: view.cancelScheduledAt ? 'stops' : 'unconfirmed',
      until: view.cloudExpiresAt ?? view.ultimateExpiresAt,
      action: 'refresh',
    }
  }
  if (view.versionLocked && view.localUltimate) {
    return {
      title: info?.kind === 'ended'
        ? 'ended'
        : 'localOnly',
      detail: 'retained',
      action: 'plans',
    }
  }
  if (info?.kind === 'ended')
    return { title: 'ended', action: 'plans' }
  return { title: 'community', detail: 'noSubscription', action: 'plans' }
}
