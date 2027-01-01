//! Entitlement & version-lock resolution (geekfun#56 contract).
//!
//! Access is decided from the server's entitlement dates and version lock.
//! Billing details describe the purchase separately, including non-renewing trials.

mod billing;
use billing::Billing;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, State};

use crate::common::console;

/// Release date of the running app version (UTC, `YYYY-MM-DD`). The release
/// workflow stamps the build date via the `APP_RELEASE_DATE` env var; the
/// fallback only covers local/dev builds — bump it on release. A version
/// stays unlocked forever when `APP_RELEASE_DATE <= versionLockHorizon`.
pub const APP_RELEASE_DATE: &str = match option_env!("APP_RELEASE_DATE") {
    Some(date) => date,
    None => "2026-09-12",
};

/// Minimum interval between two network refreshes (contract rule 2).
pub const REFRESH_MIN_INTERVAL_MS: i64 = 5 * 60 * 1000;

pub const ENTITLEMENT_ERROR_TYPE: &str = "ENTITLEMENT_REQUIRED";

/// Session health carried on every view: `signed-in`, `expired` or `anonymous`.
pub const SESSION_PHASE_SIGNED_IN: &str = "signed-in";
pub const SESSION_PHASE_EXPIRED: &str = "expired";
pub const SESSION_PHASE_ANONYMOUS: &str = "anonymous";

enum SubscriptionsError {
    /// 401 — the access token expired; a session refresh may recover.
    Unauthorized,
    Other(String),
}

/// Days since 1970-01-01 for a civil UTC date (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Parse an RFC3339 timestamp (`Z` or `±HH:MM` offset, optional fractional
/// seconds) into unix milliseconds.
pub fn parse_rfc3339_ms(value: &str) -> Option<i64> {
    let value = value.trim();
    let bytes = value.as_bytes();
    if bytes.len() < 19 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year: i64 = value.get(0..4)?.parse().ok()?;
    let month: i64 = value.get(5..7)?.parse().ok()?;
    let day: i64 = value.get(8..10)?.parse().ok()?;
    let hour: i64 = value.get(11..13)?.parse().ok()?;
    let minute: i64 = value.get(14..16)?.parse().ok()?;
    let second: i64 = value.get(17..19)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }

    let mut rest = value.get(19..)?;
    let mut millis = 0i64;
    if rest.starts_with('.') {
        let frac_end = rest[1..]
            .find(|c: char| !c.is_ascii_digit())
            .map(|i| i + 1)
            .unwrap_or(rest.len());
        let digits = &rest[1..frac_end];
        if digits.is_empty() {
            return None;
        }
        let scaled = format!("{:0<3}", &digits[..digits.len().min(3)]);
        millis = scaled.parse().ok()?;
        rest = &rest[frac_end..];
    }

    let offset_ms = match rest {
        "" | "Z" | "z" => 0,
        _ => {
            let sign = match rest.as_bytes()[0] {
                b'+' => 1,
                b'-' => -1,
                _ => return None,
            };
            let offset = &rest[1..];
            if offset.len() != 5 || offset.as_bytes()[2] != b':' {
                return None;
            }
            let oh: i64 = offset.get(0..2)?.parse().ok()?;
            let om: i64 = offset.get(3..5)?.parse().ok()?;
            sign * (oh * 3600 + om * 60) * 1000
        }
    };

    Some(
        (days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second) * 1000
            + millis
            - offset_ms,
    )
}

/// Parse a `YYYY-MM-DD` UTC date into unix milliseconds (start of day).
pub fn parse_date_utc_ms(value: &str) -> Option<i64> {
    let trimmed = value.trim();
    if trimmed.len() != 10 {
        return parse_rfc3339_ms(trimmed);
    }
    let year: i64 = trimmed.get(0..4)?.parse().ok()?;
    let month: i64 = trimmed.get(5..7)?.parse().ok()?;
    let day: i64 = trimmed.get(8..10)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    Some(days_from_civil(year, month, day) * 86_400 * 1000)
}

pub fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SubscriptionCache {
    pub fetched_at_ms: i64,
    #[serde(default)]
    pub billing: Option<Billing>,
    #[serde(rename = "cloudExpiresAt", default)]
    pub cloud_expires_at: Option<String>,
    #[serde(rename = "paidExpiresAt", default)]
    pub paid_expires_at: Option<String>,
    #[serde(rename = "ultimateExpiresAt")]
    pub ultimate_expires_at: Option<String>,
    #[serde(rename = "versionLockHorizon")]
    pub version_lock_horizon: Option<String>,
    #[serde(rename = "cancelScheduledAt")]
    pub cancel_scheduled_at: Option<String>,
}

/// Pure entitlement decision — no transport or caching semantics.
pub struct EntitlementDecision {
    /// Active local benefit (paid period or trial). Cloud access has a separate expiry.
    pub ultimate_active: bool,
    /// Active cloud access can include a trial. A local version lock does not grant it.
    pub cloud_active: bool,
    /// This app release falls under the version lock — permanent offline
    /// access to local Ultimate features.
    pub version_locked: bool,
    /// `ultimateActive || versionLocked` — the gate for local features.
    pub local_ultimate: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntitlementView {
    pub billing: Option<Billing>,
    /// Active local benefit (paid period or trial). Cloud access has a separate expiry.
    pub ultimate_active: bool,
    /// Active cloud access can include a trial. A local version lock does not grant it.
    pub cloud_active: bool,
    /// This app release falls under the version lock — permanent offline
    /// access to local Ultimate features.
    pub version_locked: bool,
    /// `ultimateActive || versionLocked` — the gate for local features.
    pub local_ultimate: bool,
    pub app_release_date: &'static str,
    pub cloud_expires_at: Option<String>,
    pub paid_expires_at: Option<String>,
    pub ultimate_expires_at: Option<String>,
    pub version_lock_horizon: Option<String>,
    pub cancel_scheduled_at: Option<String>,
    /// True when the view was derived from the cached last success instead
    /// of a fresh network response (offline / degraded / throttled).
    pub cached: bool,
    pub fetched_at_ms: Option<i64>,
    /// Session health verdict (`SESSION_PHASE_*`) — see the constant docs.
    pub session_phase: &'static str,
    pub last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refreshed_session: Option<crate::session::RefreshedSession>,
}

/// Pure entitlement decision. Fail-closed: an unparseable release date or
/// missing horizon locks the release out of version-locked features.
pub fn compute_entitlement(cache: Option<&SubscriptionCache>, now_ms: i64) -> EntitlementDecision {
    let release_ms = parse_date_utc_ms(APP_RELEASE_DATE);
    let active = |deadline: Option<&str>| {
        deadline
            .and_then(parse_rfc3339_ms)
            .is_some_and(|expires_at| expires_at > now_ms)
    };
    let ultimate_active = active(cache.and_then(|c| c.ultimate_expires_at.as_deref()));
    let cloud_active = active(cache.and_then(|c| c.cloud_expires_at.as_deref()));
    let version_locked = match (release_ms, cache) {
        (Some(release_ms), Some(cache)) => cache
            .version_lock_horizon
            .as_deref()
            .and_then(parse_rfc3339_ms)
            .is_some_and(|horizon| release_ms <= horizon),
        _ => false,
    };
    EntitlementDecision {
        ultimate_active,
        cloud_active,
        version_locked,
        local_ultimate: ultimate_active || version_locked,
    }
}

pub struct EntitlementState {
    cache: Mutex<Option<SubscriptionCache>>,
    last_success_ms: Mutex<i64>,
    cache_path: Mutex<Option<PathBuf>>,
    /// A persisted cache proves nothing about the current session.
    session_confirmed: AtomicBool,
}

impl EntitlementState {
    pub fn load(cache_path: Option<PathBuf>) -> Self {
        let cache = cache_path.as_ref().and_then(|path| {
            std::fs::read_to_string(path)
                .ok()
                .and_then(|raw| serde_json::from_str::<SubscriptionCache>(&raw).ok())
        });
        EntitlementState {
            cache: Mutex::new(cache),
            last_success_ms: Mutex::new(0),
            cache_path: Mutex::new(cache_path),
            session_confirmed: AtomicBool::new(false),
        }
    }

    pub fn confirm_session(&self) {
        self.session_confirmed.store(true, Ordering::SeqCst);
    }

    pub fn session_confirmed(&self) -> bool {
        self.session_confirmed.load(Ordering::SeqCst)
    }

    fn set_cache(&self, cache: SubscriptionCache) {
        if let Ok(raw) = serde_json::to_string(&cache) {
            if let Ok(path) = self.cache_path.lock() {
                if let Some(path) = path.as_ref() {
                    let _ = std::fs::write(path, raw);
                }
            }
        }
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(cache);
        *self
            .last_success_ms
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = now_unix_ms();
    }

    pub fn view(
        &self,
        cached: bool,
        last_error: Option<String>,
        session_phase: &'static str,
    ) -> EntitlementView {
        let binding = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        let decision = compute_entitlement(binding.as_ref(), now_unix_ms());
        EntitlementView {
            billing: binding.as_ref().and_then(|c| c.billing.clone()),
            ultimate_active: decision.ultimate_active,
            cloud_active: decision.cloud_active,
            version_locked: decision.version_locked,
            local_ultimate: decision.local_ultimate,
            app_release_date: APP_RELEASE_DATE,
            cloud_expires_at: binding.as_ref().and_then(|c| c.cloud_expires_at.clone()),
            paid_expires_at: binding.as_ref().and_then(|c| c.paid_expires_at.clone()),
            ultimate_expires_at: binding.as_ref().and_then(|c| c.ultimate_expires_at.clone()),
            version_lock_horizon: binding
                .as_ref()
                .and_then(|c| c.version_lock_horizon.clone()),
            cancel_scheduled_at: binding.as_ref().and_then(|c| c.cancel_scheduled_at.clone()),
            cached,
            fetched_at_ms: binding.as_ref().map(|c| c.fetched_at_ms),
            session_phase,
            last_error,
            refreshed_session: None,
        }
    }

    pub fn local_entitled(&self) -> bool {
        self.view(true, None, SESSION_PHASE_SIGNED_IN)
            .local_ultimate
    }

    /// Wipe the cached entitlement (logout): memory + persisted cache file.
    pub fn clear(&self) {
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = None;
        *self
            .last_success_ms
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = 0;
        self.session_confirmed.store(false, Ordering::SeqCst);
        if let Ok(path) = self.cache_path.lock() {
            if let Some(path) = path.as_ref() {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    fn last_success_ms(&self) -> i64 {
        *self
            .last_success_ms
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    fn refresh_throttled(&self) -> bool {
        now_unix_ms() - self.last_success_ms() < REFRESH_MIN_INTERVAL_MS
    }
}

pub fn entitlement_required_error(feature: &str) -> String {
    json!({
        "status": 403,
        "error_type": ENTITLEMENT_ERROR_TYPE,
        "message": format!("'{feature}' requires an Ultimate subscription"),
    })
    .to_string()
}

/// Rust-side gate for local Ultimate features. Commands return the
/// `ENTITLEMENT_REQUIRED` error and the frontend only guides.
pub fn ensure_local_ultimate(state: &EntitlementState, feature: &str) -> Result<(), String> {
    if state.local_entitled() {
        Ok(())
    } else {
        Err(entitlement_required_error(feature))
    }
}

/// Gate for commands without direct access to managed state — resolves the
/// entitlement state through the global app handle. Fails closed.
pub fn ensure_local_ultimate_global(feature: &str) -> Result<(), String> {
    use tauri::Manager;
    match crate::APP_HANDLE
        .get()
        .and_then(|handle| handle.try_state::<EntitlementState>())
    {
        Some(state) => ensure_local_ultimate(&state, feature),
        None => Err(entitlement_required_error(feature)),
    }
}

/// SSH tunnels require both a confirmed session in this run and an active
/// local Ultimate plan so a stale persisted cache cannot silently authorize SSH.
pub(crate) fn gate_ssh_tunnel_state(state: &EntitlementState) -> Result<(), String> {
    if !state.session_confirmed() {
        return Err(entitlement_required_error("SSH tunnel"));
    }
    ensure_local_ultimate(state, "SSH tunnel")
}

pub(crate) fn gate_ssh_tunnel() -> Result<(), String> {
    use tauri::Manager;
    match crate::APP_HANDLE
        .get()
        .and_then(|handle| handle.try_state::<EntitlementState>())
    {
        Some(state) => gate_ssh_tunnel_state(&state),
        None => Err(entitlement_required_error("SSH tunnel")),
    }
}

async fn fetch_subscriptions(token: &str) -> Result<SubscriptionCache, SubscriptionsError> {
    #[cfg(target_env = "ohos")]
    let handheld = crate::ohos_window::handheld();
    #[cfg(mobile_account)]
    let handheld = true;
    #[cfg(any(mobile_account, target_env = "ohos"))]
    let (url, token) = if handheld {
        (
            format!("{}/api/v1/entitlements", console::api_base_url()),
            crate::mobile_account::access(token).await.map_err(|err| {
                if err.contains(crate::session::SESSION_REJECTED_ERROR_TYPE) {
                    SubscriptionsError::Unauthorized
                } else {
                    SubscriptionsError::Other("Device storage unavailable".into())
                }
            })?,
        )
    } else {
        (
            format!("{}/api/v1/subscriptions", console::api_base_url()),
            token.to_owned(),
        )
    };
    #[cfg(desktop)]
    let url = format!("{}/api/v1/subscriptions", console::api_base_url());
    let response = console::client()
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| SubscriptionsError::Other(format!("network error: {e}")))?;
    let status = response.status();
    if !status.is_success() {
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(SubscriptionsError::Unauthorized);
        }
        return Err(SubscriptionsError::Other(format!(
            "subscriptions endpoint returned HTTP {status}"
        )));
    }
    let payload: serde_json::Value = response
        .json()
        .await
        .map_err(|e| SubscriptionsError::Other(format!("invalid subscriptions payload: {e}")))?;

    Ok(parse_subscriptions_payload(&payload, now_unix_ms()))
}

fn parse_subscriptions_payload(
    payload: &serde_json::Value,
    fetched_at_ms: i64,
) -> SubscriptionCache {
    // The geekfun API wraps successful responses in an envelope:
    //   { "code": 2000, "messages": [...], "data": { ...fields } }
    // Unwrap it so the field extraction sees the actual subscription data.
    let payload = payload.get("data").unwrap_or(payload);
    let field = |name: &str| {
        payload
            .get(name)
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    SubscriptionCache {
        fetched_at_ms,
        billing: billing::summary(payload),
        cloud_expires_at: field("cloudExpiresAt"),
        // Older servers granted cloud access only for paid subscriptions.
        paid_expires_at: if payload.get("paidExpiresAt").is_some() {
            field("paidExpiresAt")
        } else {
            field("cloudExpiresAt")
        },
        ultimate_expires_at: field("ultimateExpiresAt"),
        version_lock_horizon: field("versionLockHorizon"),
        cancel_scheduled_at: payload
            .get("subscription")
            .and_then(|s| s.get("cancelScheduledAt"))
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
            .map(str::to_string),
    }
}

/// No session means no entitlement: drop the cache rather than serve it.
fn anonymous_view(state: &EntitlementState) -> EntitlementView {
    state.clear();
    state.view(
        true,
        Some("not logged in".to_string()),
        SESSION_PHASE_ANONYMOUS,
    )
}

/// Classifies the network outcome onto a view; a rotated successor rides back
/// for the command layer to broadcast. Tauri-runtime-free for the exit tests.
async fn refresh_entitlement_core(
    token: &str,
    refresh_token: Option<&str>,
    force: bool,
    state: &EntitlementState,
    session_state: &crate::session::SessionState,
    identity: &crate::device_activation::DeviceIdentityState,
) -> Result<(EntitlementView, Option<crate::session::RefreshedSession>), String> {
    if token.trim().is_empty() {
        return Ok((anonymous_view(state), None));
    }
    state.confirm_session();
    if !force && state.refresh_throttled() {
        return Ok((state.view(true, None, SESSION_PHASE_SIGNED_IN), None));
    }
    match fetch_subscriptions(token.trim()).await {
        Ok(cache) => {
            state.set_cache(cache);
            Ok((state.view(false, None, SESSION_PHASE_SIGNED_IN), None))
        }
        Err(SubscriptionsError::Unauthorized) => {
            let lease = refresh_token.unwrap_or("").trim();
            if lease.is_empty() {
                return Ok((
                    state.view(
                        true,
                        Some("session expired".to_string()),
                        SESSION_PHASE_EXPIRED,
                    ),
                    None,
                ));
            }
            match crate::session::rotate_session(session_state, lease, &identity.payload()).await {
                Ok(refreshed) => match fetch_subscriptions(&refreshed.access_token).await {
                    Ok(cache) => {
                        state.set_cache(cache);
                        Ok((
                            state.view(false, None, SESSION_PHASE_SIGNED_IN),
                            Some(refreshed),
                        ))
                    }
                    Err(_) => Ok((
                        state.view(
                            true,
                            Some("session refresh failed".to_string()),
                            SESSION_PHASE_SIGNED_IN,
                        ),
                        Some(refreshed),
                    )),
                },
                Err(err) => {
                    if err.contains(crate::session::SESSION_REJECTED_ERROR_TYPE) {
                        Err(err)
                    } else {
                        Ok((state.view(true, Some(err), SESSION_PHASE_SIGNED_IN), None))
                    }
                }
            }
        }
        Err(SubscriptionsError::Other(err)) => {
            Ok((state.view(true, Some(err), SESSION_PHASE_SIGNED_IN), None))
        }
    }
}

/// Refresh entitlements from the server; network failures degrade to the cached
/// view (contract rule 5).
#[tauri::command]
pub async fn refresh_entitlement(
    token: String,
    refresh_token: Option<String>,
    force: bool,
    state: State<'_, EntitlementState>,
    session_state: State<'_, crate::session::SessionState>,
    identity: State<'_, crate::device_activation::DeviceIdentityState>,
    app: AppHandle,
) -> Result<EntitlementView, String> {
    let (mut view, rotated) = refresh_entitlement_core(
        &token,
        refresh_token.as_deref(),
        force,
        &state,
        &session_state,
        &identity,
    )
    .await?;
    if let Some(refreshed) = rotated {
        view.refreshed_session = Some(refreshed.clone());
        let _ = app.emit(
            "session-refreshed",
            json!({
                "accessToken": refreshed.access_token,
                "refreshToken": refreshed.refresh_token,
                "previousRefreshToken": refreshed.previous_refresh_token,
            }),
        );
    }
    if view.session_phase != SESSION_PHASE_EXPIRED {
        crate::mcp_bridge::sync_with_entitlement(&app);
    }
    Ok(view)
}

#[tauri::command]
pub fn get_entitlement(
    token_present: Option<bool>,
    state: State<'_, EntitlementState>,
    app: AppHandle,
) -> EntitlementView {
    if token_present == Some(true) {
        state.confirm_session();
        crate::mcp_bridge::sync_with_entitlement(&app);
    }
    // Cached read without a session verdict — the frontend derives the phase
    // from token facts and the next refresh corrects it.
    state.view(true, None, SESSION_PHASE_SIGNED_IN)
}

/// Seed the entitlement cache from the login handoff so the plan shows
/// instantly; the regular refresh remains the source of truth.
#[tauri::command]
pub fn seed_entitlement(
    ultimate_expires_at: Option<String>,
    version_lock_horizon: Option<String>,
    cancel_scheduled_at: Option<String>,
    state: State<'_, EntitlementState>,
) -> EntitlementView {
    seed_cache(
        &state,
        ultimate_expires_at,
        version_lock_horizon,
        cancel_scheduled_at,
    )
}

fn seed_cache(
    state: &EntitlementState,
    ultimate_expires_at: Option<String>,
    version_lock_horizon: Option<String>,
    cancel_scheduled_at: Option<String>,
) -> EntitlementView {
    if ultimate_expires_at.is_some() || version_lock_horizon.is_some() {
        state.set_cache(SubscriptionCache {
            fetched_at_ms: now_unix_ms(),
            billing: None,
            cloud_expires_at: None,
            paid_expires_at: None,
            ultimate_expires_at,
            version_lock_horizon,
            cancel_scheduled_at,
        });
    }
    state.view(true, None, SESSION_PHASE_SIGNED_IN)
}

/// Called on logout — entitlements are account-scoped, so the cached state
/// must not outlive the session (a different account on the same machine
/// must not inherit the previous account's version lock) — and stops the paid
/// MCP bridge with it.
#[tauri::command]
pub fn clear_entitlement(state: State<'_, EntitlementState>, app: AppHandle) -> EntitlementView {
    state.clear();
    crate::mcp_bridge::sync_with_entitlement(&app);
    state.view(true, None, SESSION_PHASE_ANONYMOUS)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_760_000_000_000; // 2025-10-09T06:13:20Z

    fn cache(ultimate: Option<&str>, horizon: Option<&str>) -> Option<SubscriptionCache> {
        Some(SubscriptionCache {
            fetched_at_ms: NOW,
            billing: None,
            cloud_expires_at: None,
            paid_expires_at: None,
            ultimate_expires_at: ultimate.map(str::to_string),
            version_lock_horizon: horizon.map(str::to_string),
            cancel_scheduled_at: None,
        })
    }

    #[test]
    fn parse_rfc3339_handles_utc_millis_and_offsets() {
        assert_eq!(parse_rfc3339_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(
            parse_rfc3339_ms("2026-10-09T00:00:00.000Z"),
            Some(1_791_504_000_000)
        );
        assert_eq!(
            parse_rfc3339_ms("2026-10-09T00:00:00Z"),
            parse_rfc3339_ms("2026-10-09T08:00:00+08:00")
        );
        assert_eq!(
            parse_rfc3339_ms("2026-10-09T00:00:00.5Z"),
            Some(1_791_504_000_500)
        );
        assert_eq!(parse_rfc3339_ms("not-a-date"), None);
        assert_eq!(parse_rfc3339_ms("2026-13-09T00:00:00Z"), None);
    }

    #[test]
    fn trial_is_active_but_never_version_locked() {
        let decision =
            compute_entitlement(cache(Some("2026-10-09T00:00:00.000Z"), None).as_ref(), NOW);
        assert!(decision.ultimate_active);
        assert!(!decision.cloud_active);
        assert!(!decision.version_locked);
        assert!(decision.local_ultimate);
    }

    #[test]
    fn cloud_access_is_evaluated_independently_of_local_ultimate_and_version_lock() {
        let paid = SubscriptionCache {
            fetched_at_ms: NOW,
            billing: None,
            paid_expires_at: Some("2026-10-09T00:00:00.000Z".to_string()),
            cloud_expires_at: Some("2026-10-09T00:00:00.000Z".to_string()),
            ultimate_expires_at: Some("2026-10-09T00:00:00.000Z".to_string()),
            version_lock_horizon: Some("2026-10-09T00:00:00.000Z".to_string()),
            cancel_scheduled_at: None,
        };
        let active = compute_entitlement(Some(&paid), NOW);
        assert!(active.ultimate_active);
        assert!(active.cloud_active);
        assert!(active.local_ultimate);

        let cloud_expired_local_retained = SubscriptionCache {
            fetched_at_ms: NOW,
            billing: None,
            paid_expires_at: Some("2020-01-01T00:00:00.000Z".to_string()),
            cloud_expires_at: Some("2020-01-01T00:00:00.000Z".to_string()),
            ultimate_expires_at: Some("2026-10-09T00:00:00.000Z".to_string()),
            version_lock_horizon: Some("2027-01-01T00:00:00.000Z".to_string()),
            cancel_scheduled_at: None,
        };
        let split = compute_entitlement(Some(&cloud_expired_local_retained), NOW);
        assert!(split.ultimate_active);
        assert!(!split.cloud_active);
        assert!(split.version_locked);
        assert!(split.local_ultimate);

        // Legacy persisted cache files without cloudExpiresAt load cleanly and keep offline version lock.
        let legacy: SubscriptionCache = serde_json::from_str(
            r#"{"fetched_at_ms":1,"ultimateExpiresAt":"2020-01-01T00:00:00.000Z","versionLockHorizon":"2027-01-01T00:00:00.000Z","cancelScheduledAt":null}"#,
        )
        .expect("legacy cache deserializes");
        assert!(legacy.cloud_expires_at.is_none());
        let offline = compute_entitlement(Some(&legacy), NOW);
        assert!(!offline.ultimate_active);
        assert!(!offline.cloud_active);
        assert!(offline.version_locked);
        assert!(offline.local_ultimate);

        // Payload parser extracts cloudExpiresAt alongside ultimateExpiresAt and versionLockHorizon.
        let parsed = parse_subscriptions_payload(
            &json!({
                "code": 2000,
                "data": {
                    "cloudExpiresAt": "2027-05-01T00:00:00.000Z",
                    "ultimateExpiresAt": "2027-06-01T00:00:00.000Z",
                    "versionLockHorizon": "2027-05-01T00:00:00.000Z",
                    "subscription": { "cancelScheduledAt": "2027-04-01T00:00:00.000Z" }
                }
            }),
            NOW,
        );
        assert_eq!(
            parsed.cloud_expires_at.as_deref(),
            Some("2027-05-01T00:00:00.000Z")
        );
        assert_eq!(
            parsed.ultimate_expires_at.as_deref(),
            Some("2027-06-01T00:00:00.000Z")
        );
        assert_eq!(
            parsed.cancel_scheduled_at.as_deref(),
            Some("2027-04-01T00:00:00.000Z")
        );
    }

    #[test]
    fn expired_trial_without_horizon_falls_back_to_free() {
        let decision =
            compute_entitlement(cache(Some("2020-01-01T00:00:00.000Z"), None).as_ref(), NOW);
        assert!(!decision.ultimate_active);
        assert!(!decision.version_locked);
        assert!(!decision.local_ultimate);
    }

    #[test]
    fn expired_subscription_stays_version_locked_for_older_releases() {
        let decision = compute_entitlement(
            cache(
                Some("2020-01-01T00:00:00.000Z"),
                Some("2027-01-01T00:00:00.000Z"),
            )
            .as_ref(),
            NOW,
        );
        assert!(!decision.ultimate_active);
        assert!(decision.version_locked);
        assert!(decision.local_ultimate);
    }

    #[test]
    fn releases_after_the_horizon_need_renewal() {
        let decision =
            compute_entitlement(cache(None, Some("2020-01-01T00:00:00.000Z")).as_ref(), NOW);
        assert!(
            decision.version_locked == (parse_date_utc_ms(APP_RELEASE_DATE).unwrap() <= 0),
            "release date must stay a plain YYYY-MM-DD for the version-lock check"
        );
        let fresh =
            compute_entitlement(cache(None, Some("2999-01-01T00:00:00.000Z")).as_ref(), NOW);
        assert!(fresh.version_locked);
        assert!(fresh.local_ultimate);
    }

    #[test]
    fn no_cache_means_community_mode() {
        let decision = compute_entitlement(None, NOW);
        assert!(!decision.ultimate_active);
        assert!(!decision.version_locked);
        assert!(!decision.local_ultimate);
    }

    #[test]
    fn entitlement_error_is_structured() {
        let raw = entitlement_required_error("AI");
        assert!(raw.contains(ENTITLEMENT_ERROR_TYPE));
        assert!(raw.contains("AI"));
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "sqlkit-entitlement-seed-{tag}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    /// One shared mock server; each test keys its mocks uniquely.
    async fn console_server() -> &'static wiremock::MockServer {
        use tokio::sync::OnceCell;
        static SERVER: OnceCell<&'static wiremock::MockServer> = OnceCell::const_new();
        SERVER
            .get_or_init(|| async {
                let server = wiremock::MockServer::start().await;
                std::env::set_var("SQLKIT_CONSOLE_API_URL", server.uri());
                let leaked: &'static wiremock::MockServer = &*Box::leak(Box::new(server));
                leaked
            })
            .await
    }

    fn identity_state(tag: &str) -> crate::device_activation::DeviceIdentityState {
        crate::device_activation::DeviceIdentityState::load(temp_dir(tag))
    }

    fn mock_refresh_lease(lease: &str, status: u16, body: serde_json::Value) -> wiremock::Mock {
        struct BodyContains(String);
        impl wiremock::Match for BodyContains {
            fn matches(&self, request: &wiremock::Request) -> bool {
                let needle = self.0.as_bytes();
                request
                    .body
                    .as_slice()
                    .windows(needle.len())
                    .any(|window| window == needle)
            }
        }
        wiremock::Mock::given(wiremock::matchers::method("POST"))
            .and(wiremock::matchers::path("/api/v1/auth/refresh"))
            .and(BodyContains(lease.to_string()))
            .respond_with(wiremock::ResponseTemplate::new(status).set_body_json(body))
    }

    fn mock_subscriptions(token: &str, status: u16, body: serde_json::Value) -> wiremock::Mock {
        wiremock::Mock::given(wiremock::matchers::method("GET"))
            .and(wiremock::matchers::path("/api/v1/subscriptions"))
            .and(wiremock::matchers::header(
                "Authorization",
                format!("Bearer {token}"),
            ))
            .respond_with(wiremock::ResponseTemplate::new(status).set_body_json(body))
    }

    #[tokio::test]
    async fn a_transient_rotation_failure_can_retry_the_same_lease() {
        let server = console_server().await;
        let lease = format!("transient-{}", uuid::Uuid::new_v4().simple());
        let state = crate::session::SessionState::default();
        let identity = identity_state("transient-rotation").payload();
        let failure = mock_refresh_lease(&lease, 503, json!({ "code": 5000 }))
            .expect(1)
            .mount_as_scoped(server)
            .await;
        assert!(crate::session::rotate_session(&state, &lease, &identity)
            .await
            .is_err());
        drop(failure);
        let success = mock_refresh_lease(
            &lease,
            200,
            json!({
                "code": 2000,
                "data": { "access_token": "next-access", "refresh_token": "next-lease" }
            }),
        )
        .expect(1)
        .mount_as_scoped(server)
        .await;
        let rotated = crate::session::rotate_session(&state, &lease, &identity)
            .await
            .expect("retry after transient failure");
        assert_eq!(rotated.previous_refresh_token, lease);
        drop(success);
    }

    #[tokio::test]
    async fn concurrent_rotations_share_the_successor_without_replaying_the_lease() {
        let server = console_server().await;
        let lease = format!("concurrent-{}", uuid::Uuid::new_v4().simple());
        let response = mock_refresh_lease(
            &lease,
            200,
            json!({
                "code": 2000,
                "data": { "access_token": "next-access", "refresh_token": "next-lease" }
            }),
        )
        .expect(1)
        .mount_as_scoped(server)
        .await;
        let state = crate::session::SessionState::default();
        let identity = identity_state("concurrent-rotation").payload();
        let (first, second) = tokio::join!(
            crate::session::rotate_session(&state, &lease, &identity),
            crate::session::rotate_session(&state, &lease, &identity),
        );
        let first = first.expect("first rotation");
        let second = second.expect("shared rotation");
        assert_eq!(first.refresh_token, second.refresh_token);
        assert_eq!(second.previous_refresh_token, lease);
        drop(response);
    }

    #[test]
    fn views_carry_the_derived_session_phase() {
        let state = EntitlementState::load(None);
        assert_eq!(
            state
                .view(true, None, SESSION_PHASE_SIGNED_IN)
                .session_phase,
            SESSION_PHASE_SIGNED_IN
        );
        assert_eq!(
            state.view(true, None, SESSION_PHASE_EXPIRED).session_phase,
            SESSION_PHASE_EXPIRED
        );
        assert_eq!(
            state
                .view(
                    true,
                    Some("not logged in".to_string()),
                    SESSION_PHASE_ANONYMOUS
                )
                .session_phase,
            SESSION_PHASE_ANONYMOUS
        );
    }

    #[test]
    fn seed_without_snapshot_fields_leaves_the_cache_empty() {
        let state = EntitlementState::load(None);
        let view = seed_cache(&state, None, None, None);
        assert!(view.fetched_at_ms.is_none());
        assert!(!view.local_ultimate);
    }

    #[test]
    fn seed_persists_the_snapshot_and_survives_a_restart() {
        let dir = temp_dir("seed");
        let path = dir.join("cache.json");
        let state = EntitlementState::load(Some(path.clone()));

        let view = seed_cache(
            &state,
            Some("2999-01-01T00:00:00.000Z".to_string()),
            Some("2020-01-01T00:00:00.000Z".to_string()),
            None,
        );
        assert!(view.local_ultimate);
        assert!(view.fetched_at_ms.is_some());
        assert!(path.exists(), "seeded snapshot must be persisted");

        let reloaded = EntitlementState::load(Some(path));
        assert!(reloaded.local_entitled(), "seeded cache survives a restart");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_persisted_cache_alone_is_not_a_session() {
        let dir = temp_dir("session-claim");
        let path = dir.join("cache.json");
        let state = EntitlementState::load(Some(path.clone()));
        seed_cache(
            &state,
            Some("2999-01-01T00:00:00.000Z".to_string()),
            None,
            None,
        );

        assert!(state.local_entitled());
        assert!(!state.session_confirmed());

        state.confirm_session();
        assert!(state.session_confirmed());

        let view = anonymous_view(&state);
        assert!(!state.session_confirmed());
        assert!(!view.local_ultimate);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn anonymous_refresh_drops_a_leftover_cache() {
        let dir = temp_dir("anonymous");
        let path = dir.join("cache.json");
        let state = EntitlementState::load(Some(path.clone()));
        seed_cache(
            &state,
            Some("2999-01-01T00:00:00.000Z".to_string()),
            Some("2020-01-01T00:00:00.000Z".to_string()),
            None,
        );
        assert!(state.local_entitled());
        assert!(path.exists());

        let view = anonymous_view(&state);

        assert!(!view.local_ultimate, "no session must mean no entitlement");
        assert_eq!(view.last_error.as_deref(), Some("not logged in"));
        assert!(!state.local_entitled());
        assert!(
            !path.exists(),
            "the leftover cache must not outlive the account session"
        );

        let reloaded = EntitlementState::load(Some(path));
        assert!(!reloaded.local_entitled());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn refresh_without_bearer_reports_anonymous() {
        let state = EntitlementState::load(None);
        let (view, rotated) = refresh_entitlement_core(
            " ",
            None,
            true,
            &state,
            &crate::session::SessionState::default(),
            &identity_state("identity-anon"),
        )
        .await
        .expect("no-bearer refresh resolves");

        assert_eq!(view.session_phase, SESSION_PHASE_ANONYMOUS);
        assert_eq!(view.last_error, Some("not logged in".to_string()));
        assert!(rotated.is_none());
        assert!(
            !state.session_confirmed(),
            "no bearer means this run has no session to claim"
        );
    }

    #[tokio::test]
    async fn refresh_maps_a_successful_check_to_signed_in() {
        if !cfg!(debug_assertions) {
            return; // the console base URL is fixed to prod in release builds
        }
        let server = console_server().await;
        let token = format!("bearer-ok-{}", uuid::Uuid::new_v4().simple());
        mock_subscriptions(
            &token,
            200,
            json!({ "code": 2000, "data": {
                "ultimateExpiresAt": "2999-01-01T00:00:00.000Z",
                "cloudExpiresAt": "2999-01-01T00:00:00.000Z",
                "paidExpiresAt": null,
                "trial": {
                    "productId": "geekfun-data-studio-ultimate",
                    "status": "trialing",
                    "trialEnd": "2999-01-01T00:00:00.000Z"
                }
            } }),
        )
        .mount(server)
        .await;

        let state = EntitlementState::load(None);
        let (view, rotated) = refresh_entitlement_core(
            &token,
            None,
            true,
            &state,
            &crate::session::SessionState::default(),
            &identity_state("identity-ok"),
        )
        .await
        .expect("successful check resolves");

        assert!(view.ultimate_active);
        assert!(view.local_ultimate);
        assert_eq!(view.cloud_expires_at, view.ultimate_expires_at);
        assert_eq!(view.paid_expires_at, None);
        assert_eq!(
            json!(view)["billing"],
            json!({"kind":"trial","until":"2999-01-01T00:00:00.000Z"})
        );
        assert_eq!(view.session_phase, SESSION_PHASE_SIGNED_IN);
        assert!(rotated.is_none());
        assert!(
            state.session_confirmed(),
            "a bearer marks this run as having a session"
        );
    }

    #[tokio::test]
    async fn refresh_maps_an_expired_bearer_without_lease_to_expired() {
        if !cfg!(debug_assertions) {
            return;
        }
        let server = console_server().await;
        let token = format!("bearer-dead-{}", uuid::Uuid::new_v4().simple());
        mock_subscriptions(&token, 401, json!({}))
            .mount(server)
            .await;

        let state = EntitlementState::load(None);
        let (view, rotated) = refresh_entitlement_core(
            &token,
            None,
            true,
            &state,
            &crate::session::SessionState::default(),
            &identity_state("identity-dead"),
        )
        .await
        .expect("a 401 without a lease still resolves to a view");

        assert_eq!(view.session_phase, SESSION_PHASE_EXPIRED);
        assert_eq!(view.last_error, Some("session expired".to_string()));
        assert!(rotated.is_none());
    }

    #[tokio::test]
    async fn refresh_propagates_a_deliberate_rotation_rejection() {
        if !cfg!(debug_assertions) {
            return;
        }
        let server = console_server().await;
        let token = format!("bearer-rot-reject-{}", uuid::Uuid::new_v4().simple());
        let lease = format!("lease-reject-{}", uuid::Uuid::new_v4().simple());
        mock_subscriptions(&token, 401, json!({}))
            .mount(server)
            .await;
        mock_refresh_lease(
            &lease,
            401,
            json!({ "code": 4010, "messages": ["lease revoked"] }),
        )
        .mount(server)
        .await;

        let state = EntitlementState::load(None);
        let result = refresh_entitlement_core(
            &token,
            Some(&lease),
            true,
            &state,
            &crate::session::SessionState::default(),
            &identity_state("identity-rot-reject"),
        )
        .await;

        let err = result.expect_err("a deliberate rejection must propagate");
        assert!(err.contains(crate::session::SESSION_REJECTED_ERROR_TYPE));
    }

    #[tokio::test]
    async fn refresh_broadcasts_a_rotated_session_and_retries_the_check() {
        if !cfg!(debug_assertions) {
            return;
        }
        let server = console_server().await;
        let token = format!("bearer-rot-ok-{}", uuid::Uuid::new_v4().simple());
        let lease = format!("lease-rot-ok-{}", uuid::Uuid::new_v4().simple());
        let rotated_token = format!("bearer-rot-ok-next-{}", uuid::Uuid::new_v4().simple());
        mock_subscriptions(&token, 401, json!({}))
            .mount(server)
            .await;
        mock_refresh_lease(
            &lease,
            200,
            json!({
                "code": 2000,
                "data": {
                    "access_token": rotated_token,
                    "refresh_token": format!("{lease}-next"),
                },
            }),
        )
        .mount(server)
        .await;
        mock_subscriptions(
            &rotated_token,
            200,
            json!({ "code": 2000, "data": { "ultimateExpiresAt": "2999-01-01T00:00:00.000Z" } }),
        )
        .mount(server)
        .await;

        let state = EntitlementState::load(None);
        let (view, rotated) = refresh_entitlement_core(
            &token,
            Some(&lease),
            true,
            &state,
            &crate::session::SessionState::default(),
            &identity_state("identity-rot-ok"),
        )
        .await
        .expect("rotated retry resolves");

        assert!(
            view.ultimate_active,
            "rotated retry lost the entitlement: {:?}",
            view.last_error
        );
        assert_eq!(view.session_phase, SESSION_PHASE_SIGNED_IN);
        let rotated = rotated.expect("a rotated session rides back");
        assert_eq!(rotated.access_token, rotated_token);
        assert_eq!(rotated.refresh_token, format!("{lease}-next"));
    }

    #[test]
    fn ssh_tunnel_gate_requires_confirmed_session_and_active_plan() {
        let dir = std::env::temp_dir().join(format!("sqlkit-ent-ssh-{}", uuid::Uuid::new_v4()));
        let state = EntitlementState::load(Some(dir.join("cache.json")));

        assert!(gate_ssh_tunnel_state(&state).is_err());

        seed_cache(
            &state,
            Some("2999-01-01T00:00:00.000Z".to_string()),
            None,
            None,
        );
        assert!(state.local_entitled());
        assert!(!state.session_confirmed());
        let err = gate_ssh_tunnel_state(&state).expect_err("unconfirmed cache must not allow SSH");
        assert!(err.contains(ENTITLEMENT_ERROR_TYPE));

        state.confirm_session();
        assert!(gate_ssh_tunnel_state(&state).is_ok());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
