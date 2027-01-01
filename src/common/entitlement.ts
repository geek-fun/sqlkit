export const ENTITLEMENT_ERROR_TYPE = 'ENTITLEMENT_REQUIRED'
export const SESSION_REJECTED_ERROR_TYPE = 'SESSION_REJECTED'
export const SSH_TUNNEL_STRIPPED_ERROR_TYPE = 'SSH_TUNNEL_STRIPPED'

export const UPGRADE_URL = 'https://www.geekfun.club/pricing'

export type PaidFeature
  = | 'ai'
    | 'er_diagram'
    | 'transfer'
    | 'ssh_tunnel'
    | 'mcp_bridge'

type BillingSummary
  = | { kind: 'trial', until: string }
    | { kind: 'subscription', huawei: boolean, trial: boolean, renews: boolean | null, until: string | null }
    | { kind: 'lifetime' | 'ended' | 'pending' | 'unknown' }

export const MAX_ENTITLEMENT_TIMER_MS = 2_147_483_647
export const ENTITLEMENT_STALE_AGE_MS = 5 * 60_000
export const ENTITLEMENT_RETRY_THROTTLE_MS = 60_000
export const ENTITLEMENT_EXPIRY_RETRY_DELAYS_MS = [60_000, 5 * 60_000] as const

export type EntitlementView = {
  billing?: BillingSummary | null
  refreshedSession?: {
    access_token: string
    refresh_token: string
    previous_refresh_token: string
  }
  ultimateActive: boolean
  cloudActive?: boolean
  versionLocked: boolean
  localUltimate: boolean
  appReleaseDate: string
  cloudExpiresAt?: string | null
  paidExpiresAt?: string | null
  ultimateExpiresAt: string | null
  versionLockHorizon: string | null
  cancelScheduledAt: string | null
  cached: boolean
  fetchedAtMs: number | null
  /** Structured session verdict from the last refresh — see common/sessionPhase. */
  sessionPhase: string | null
  lastError: string | null
}

const parseDeadline = (value: string | null | undefined): number | null => {
  if (!value)
    return null
  const ms = Date.parse(value)
  return Number.isFinite(ms)
    ? ms
    : null
}

export const nearestEntitlementDeadline = (
  view: EntitlementView | null,
  nowMs = Date.now(),
): number | null => {
  if (!view)
    return null
  const candidates = [
    view.cloudActive !== false
      ? parseDeadline(view.cloudExpiresAt)
      : null,
    view.ultimateActive
      ? parseDeadline(view.ultimateExpiresAt)
      : null,
  ].filter((ms): ms is number => ms !== null && ms > nowMs)
  if (!candidates.length)
    return null
  return candidates.reduce((earliest, ms) => (ms < earliest
    ? ms
    : earliest))
}

export const isEntitlementViewStale = (
  view: EntitlementView | null,
  nowMs = Date.now(),
  maxAgeMs = ENTITLEMENT_STALE_AGE_MS,
): boolean => {
  if (!view)
    return true
  if (view.lastError || view.cached)
    return true
  const cloudEnd = parseDeadline(view.cloudExpiresAt)
  if (view.cloudActive && cloudEnd !== null && cloudEnd <= nowMs)
    return true
  const ultimateEnd = parseDeadline(view.ultimateExpiresAt)
  if (view.ultimateActive && ultimateEnd !== null && ultimateEnd <= nowMs)
    return true
  return nowMs - (view.fetchedAtMs ?? 0) >= maxAgeMs
}

/**
 * Rust commands signal structured outcomes via JSON error strings carrying
 * an `error_type` field.
 */
export function errorCarriesType(error: unknown, type: string): boolean {
  if (!error)
    return false
  if (typeof error === 'object' && 'errorType' in error) {
    return (error as { errorType?: string }).errorType === type
  }
  const raw = typeof error === 'string'
    ? error
    : String(error)
  try {
    const parsed = JSON.parse(raw) as { error_type?: string }
    return parsed.error_type === type
  }
  catch {
    return raw.includes(type)
  }
}

export function isEntitlementError(error: unknown): boolean {
  return errorCarriesType(error, ENTITLEMENT_ERROR_TYPE)
}

/**
 * The refresh lease was deliberately rejected server-side (expired /
 * revoked / reuse) — the stored lease is dead and must be dropped.
 */
export function isSessionRejected(error: unknown): boolean {
  return errorCarriesType(error, SESSION_REJECTED_ERROR_TYPE)
}

/**
 * SSH tunnelling is Ultimate-only. A saved tunnel must never dead-end a
 * connection on a free plan: the tunnel is dropped and the database is
 * reached directly instead. The tunnel config itself stays untouched on disk.
 */
export function shouldStripSshTunnel(
  sshTunnelEnabled: boolean | undefined,
  localUltimate: boolean,
): boolean {
  return sshTunnelEnabled === true && !localUltimate
}

/**
 * Tag a connect failure as "the saved SSH tunnel was dropped for this attempt".
 * A fresh Error is returned so the caller's error is left untouched.
 */
export function markSshTunnelStripped(error: Error): Error {
  return Object.assign(new Error(error.message), {
    errorType: SSH_TUNNEL_STRIPPED_ERROR_TYPE,
  })
}

/**
 * The attempt failed only after the saved SSH tunnel was dropped for lack of
 * entitlement — the UI must explain that instead of blaming the database host.
 */
export function isSshTunnelStrippedError(error: unknown): boolean {
  return errorCarriesType(error, SSH_TUNNEL_STRIPPED_ERROR_TYPE)
}
