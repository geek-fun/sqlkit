use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::ai_permissions::{
    load_permission_policy, read_permission_config, AiPolicy, PolicyAction, AI_POLICY_LOCK,
};
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Json;
use data_studio_agent::capabilities::registry;
use data_studio_agent::capabilities::types::{Capability, RiskLevel, SourceKind};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::net::Ipv4Addr;
use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;
use tokio::net::TcpListener;
use tokio::sync::oneshot;

// ---------------------------------------------------------------------------
// Managed state (Tauri)
// ---------------------------------------------------------------------------

// Mirrors `data_studio_agent::mcp_bridge_auth`; swap to direct re-use once the crate tag ships.
const DISCOVERY_FILE_NAME: &str = "mcp-discovery.json";
const LEGACY_TOKEN_FILE_NAME: &str = "mcp-token";
const LEGACY_PORT_FILE_NAME: &str = "mcp-port";
const UNAUTHORIZED_MESSAGE: &str =
    "Unauthorized: missing or invalid MCP bridge token. Update @geek-fun/data-studio-mcp and restart your MCP client.";

#[derive(Deserialize, Serialize)]
struct BridgeDiscovery {
    port: u16,
    token: String,
}

fn generate_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

fn is_valid_token_format(token: &str) -> bool {
    token.len() == 64
        && token
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn constant_time_eq(expected: &str, candidate: &str) -> bool {
    let expected = expected.as_bytes();
    let candidate = candidate.as_bytes();
    let mut diff = expected.len() ^ candidate.len();
    for (idx, &byte) in expected.iter().enumerate() {
        let other = candidate.get(idx).copied().unwrap_or(0);
        diff |= usize::from(byte ^ other);
    }
    diff == 0
}

fn is_valid_loopback_host(hosts: &[&str], bound_port: u16) -> bool {
    let [host] = hosts else {
        return false;
    };
    let ipv4 = format!("127.0.0.1:{bound_port}");
    let localhost = format!("localhost:{bound_port}");
    *host == ipv4 || host.eq_ignore_ascii_case(&localhost)
}

fn extract_bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
}

fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn lock_discovery(dir: &Path) -> io::Result<File> {
    // Keep the lock file in place so all writers lock the same file across replacements.
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let lock = options.open(dir.join(".mcp-discovery.lock"))?;
    lock.lock()?;
    Ok(lock)
}

fn write_discovery_file(app_data_dir: &Path, port: u16, token: &str) -> Result<(), String> {
    if port == 0 || !is_valid_token_format(token) {
        return Err("Failed to write discovery file: invalid port or token".into());
    }
    let contents = serde_json::to_vec(&BridgeDiscovery {
        port,
        token: token.to_owned(),
    })
    .map_err(|e| format!("Failed to serialize discovery record: {e}"))?;
    ensure_private_dir(app_data_dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;
    let _lock =
        lock_discovery(app_data_dir).map_err(|e| format!("Failed to lock discovery file: {e}"))?;
    let temp = app_data_dir.join(format!(".{DISCOVERY_FILE_NAME}-{}", uuid::Uuid::new_v4()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let result = (|| {
        let mut file = options.open(&temp)?;
        file.write_all(&contents)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temp, app_data_dir.join(DISCOVERY_FILE_NAME))
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("Failed to write discovery file: {e}"));
    }
    // Remove pre-upgrade split files under the lock so shutdown never exposes stale leftovers.
    let _ = std::fs::remove_file(app_data_dir.join(LEGACY_PORT_FILE_NAME));
    let _ = std::fs::remove_file(app_data_dir.join(LEGACY_TOKEN_FILE_NAME));
    Ok(())
}

fn read_discovery_file(app_data_dir: &Path) -> io::Result<BridgeDiscovery> {
    let contents = std::fs::read(app_data_dir.join(DISCOVERY_FILE_NAME))?;
    let discovery: BridgeDiscovery = serde_json::from_slice(&contents)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    if discovery.port == 0 || !is_valid_token_format(&discovery.token) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid MCP bridge port or token format",
        ));
    }
    Ok(discovery)
}

fn clear_discovery_file(app_data_dir: &Path, port: u16, token: &str) {
    let Ok(_lock) = lock_discovery(app_data_dir) else {
        return;
    };
    let Ok(saved) = read_discovery_file(app_data_dir) else {
        return;
    };
    if saved.port == port && constant_time_eq(token, &saved.token) {
        let _ = std::fs::remove_file(app_data_dir.join(DISCOVERY_FILE_NAME));
    }
}

fn remove_legacy_discovery_files(app_data_dir: &Path) {
    let _ = std::fs::remove_file(app_data_dir.join(LEGACY_PORT_FILE_NAME));
    let _ = std::fs::remove_file(app_data_dir.join(LEGACY_TOKEN_FILE_NAME));
}

pub struct McpServerHandle {
    pub shutdown_tx: Mutex<Option<oneshot::Sender<()>>>,
    pub server_task: Mutex<Option<tokio::task::JoinHandle<()>>>,
    active_discovery: Mutex<Option<(PathBuf, u16, String)>>,
}

impl McpServerHandle {
    pub fn new() -> Self {
        Self {
            shutdown_tx: Mutex::new(None),
            server_task: Mutex::new(None),
            active_discovery: Mutex::new(None),
        }
    }
}

pub(crate) fn cleanup_on_exit(handle: &AppHandle) {
    if let Some(server_handle) = handle.try_state::<McpServerHandle>() {
        if let Some(sender) = server_handle.shutdown_tx.lock().unwrap().take() {
            let _ = sender.send(());
        }
        if let Some((dir, port, token)) = server_handle.active_discovery.lock().unwrap().take() {
            clear_discovery_file(&dir, port, &token);
        }
    }
}

// ---------------------------------------------------------------------------
// Session registry — tray visibility into Data Studio MCP server traffic
// ---------------------------------------------------------------------------

/// data-studio-mcp polls every ~10s, so three missed polls drop a session.
const SESSION_TTL: Duration = Duration::from_secs(30);
/// Upper bound so a misbehaving client cannot grow the map without limit.
const MAX_SESSIONS: usize = 50;
const SESSION_HEADER: &str = "x-data-studio-session";
const CLIENT_HEADER: &str = "x-data-studio-client";

#[derive(Debug, Clone)]
pub struct SessionEntry {
    pub client: Option<String>,
    pub version: Option<String>,
    pub last_seen: Instant,
}

#[derive(Default)]
pub struct McpSessionRegistry {
    sessions: Mutex<HashMap<String, SessionEntry>>,
    anonymous_last_seen: Mutex<Option<Instant>>,
}

/// Why the bridge is not running, when the reason is a gate rather than the
/// user turning `auto_start` off (which shows as a plain "Stopped").
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BridgeStopReason {
    SubscriptionRequired,
}

#[derive(Default)]
pub struct BridgeStopStatus {
    pub reason: Mutex<Option<BridgeStopReason>>,
}

impl McpSessionRegistry {
    fn prune(sessions: &mut HashMap<String, SessionEntry>) {
        sessions.retain(|_, entry| entry.last_seen.elapsed() < SESSION_TTL);
    }

    /// Record a request from the Data Studio MCP server. Requests without the
    /// identity headers (older npm releases) still count, as anonymous traffic.
    pub fn note_activity(
        &self,
        session_id: Option<String>,
        client: Option<String>,
        version: Option<String>,
    ) {
        let now = Instant::now();
        match session_id {
            Some(id) if !id.is_empty() => {
                let mut sessions = self.sessions.lock().unwrap();
                Self::prune(&mut sessions);
                if sessions.len() >= MAX_SESSIONS && !sessions.contains_key(&id) {
                    return;
                }
                sessions.insert(
                    id,
                    SessionEntry {
                        client,
                        version,
                        last_seen: now,
                    },
                );
            }
            _ => {
                *self.anonymous_last_seen.lock().unwrap() = Some(now);
            }
        }
    }

    /// Sessions seen within the TTL, ordered by last activity.
    pub fn live_sessions(&self) -> Vec<SessionEntry> {
        let mut sessions = self.sessions.lock().unwrap();
        Self::prune(&mut sessions);
        let mut entries: Vec<SessionEntry> = sessions.values().cloned().collect();
        entries.sort_by_key(|entry| entry.last_seen);
        entries
    }

    /// Seconds since the last header-less request, when within the TTL.
    pub fn anonymous_age_secs(&self) -> Option<u64> {
        let last = *self.anonymous_last_seen.lock().unwrap();
        last.map(|seen| seen.elapsed().as_secs())
            .filter(|age| *age < SESSION_TTL.as_secs())
    }
}

/// Strip control characters and cap the length for tray rendering — the
/// header comes from an external process.
fn sanitize_label(raw: &str, max: usize) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(max)
        .collect()
}

/// `data-studio-mcp/0.1.12 (ZCode)` → `(version, client)`.
fn parse_client_header(raw: &str) -> (Option<String>, Option<String>) {
    let cleaned = sanitize_label(raw, 96);
    let mut parts = cleaned.splitn(2, ' ');
    let product = parts.next().unwrap_or_default();
    let version = product
        .split_once('/')
        .map(|(_, v)| sanitize_label(v, 24))
        .filter(|v| !v.is_empty());
    let client = parts
        .next()
        .map(str::trim)
        .and_then(|rest| rest.strip_prefix('('))
        .and_then(|rest| rest.strip_suffix(')'))
        .map(|name| sanitize_label(name, 48))
        .filter(|name| !name.is_empty());
    (version, client)
}

fn note_bridge_traffic(handle: &AppHandle, headers: &HeaderMap) {
    let session_id = headers
        .get(SESSION_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(|value| sanitize_label(value, 64))
        .filter(|value| !value.is_empty());
    let (version, client) = headers
        .get(CLIENT_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(parse_client_header)
        .unwrap_or((None, None));
    if let Some(registry) = handle.try_state::<McpSessionRegistry>() {
        registry.note_activity(session_id, client, version);
    }
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpConfig {
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default = "default_auto_start")]
    pub auto_start: bool,
    #[serde(default)]
    pub policy: AiPolicy,
}

fn default_auto_start() -> bool {
    true
}

impl McpConfig {
    pub fn load(app_data_dir: &Path) -> Self {
        let path = app_data_dir.join("mcp-config.json");
        match std::fs::read_to_string(&path) {
            Ok(s) => match serde_json::from_str(&s) {
                Ok(cfg) => cfg,
                Err(e) => {
                    log::warn!(
                        "Failed to parse mcp-config.json (corrupt?): {}. Using defaults.",
                        e
                    );
                    McpConfig::default()
                }
            },
            Err(_) => McpConfig::default(),
        }
    }

    pub fn save(&self, app_data_dir: &Path) -> Result<(), String> {
        let path = app_data_dir.join("mcp-config.json");
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        let temporary = app_data_dir.join(format!("mcp-config-{}.tmp", uuid::Uuid::new_v4()));
        std::fs::write(&temporary, &json)
            .map_err(|e| format!("Failed to write MCP config: {e}"))?;
        std::fs::rename(&temporary, &path).map_err(|e| {
            let _ = std::fs::remove_file(&temporary);
            format!("Failed to save MCP config: {e}")
        })
    }
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            port: None,
            auto_start: true,
            policy: AiPolicy::default(),
        }
    }
}

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct InvokeRequest {
    name: String,
    args: Value,
    connection_id: Option<String>,
}

#[derive(Serialize)]
pub struct InvokeResponse {
    status: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

impl InvokeResponse {
    fn ok(data: Value) -> Self {
        Self {
            status: 200,
            data: Some(data),
            message: None,
        }
    }

    fn error(status: u16, message: String) -> Self {
        Self {
            status,
            data: None,
            message: Some(message),
        }
    }
}

// ---------------------------------------------------------------------------
// Axum application state
// ---------------------------------------------------------------------------

struct AuthConfig {
    port: u16,
    token: String,
}

struct BridgeState {
    handle: AppHandle,
    app_name: &'static str,
}

fn with_no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn guard_local_request(
    State(auth): State<Arc<AuthConfig>>,
    req: Request,
    next: Next,
) -> Response {
    let hosts: Option<Vec<&str>> = req
        .headers()
        .get_all(header::HOST)
        .iter()
        .map(|value| value.to_str().ok())
        .collect();
    let valid_host = hosts
        .as_deref()
        .is_some_and(|list| is_valid_loopback_host(list, auth.port));
    if req.headers().contains_key(header::ORIGIN) || !valid_host {
        return with_no_store(
            (
                StatusCode::FORBIDDEN,
                Json(InvokeResponse::error(
                    403,
                    "Forbidden: invalid Host or browser Origin header".into(),
                )),
            )
                .into_response(),
        );
    }
    with_no_store(next.run(req).await)
}

async fn require_bearer_auth(
    State(auth): State<Arc<AuthConfig>>,
    req: Request,
    next: Next,
) -> Response {
    let authorized = extract_bearer_token(req.headers())
        .is_some_and(|candidate| constant_time_eq(&auth.token, candidate));
    if !authorized {
        return with_no_store(
            (
                StatusCode::UNAUTHORIZED,
                Json(InvokeResponse::error(401, UNAUTHORIZED_MESSAGE.into())),
            )
                .into_response(),
        );
    }
    next.run(req).await
}

fn apply_security_layers<S>(
    protected: axum::Router<S>,
    public: axum::Router<S>,
    auth: Arc<AuthConfig>,
) -> axum::Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    let protected = protected.route_layer(middleware::from_fn_with_state(
        auth.clone(),
        require_bearer_auth,
    ));
    public
        .merge(protected)
        .layer(middleware::from_fn_with_state(auth, guard_local_request))
}

fn build_router(state: Arc<BridgeState>, auth: Arc<AuthConfig>) -> axum::Router {
    let protected = axum::Router::new()
        .route("/tools", post(handle_tools))
        .route("/invoke", post(handle_invoke));
    let public = axum::Router::new().route("/health", get(handle_health));
    apply_security_layers(protected, public, auth).with_state(state)
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

fn tools_payload(policy: &AiPolicy) -> Value {
    let reg = registry::registry();
    let caps = reg.agent_tools();
    let notice = policy.policy_notice();

    let tools: Vec<Value> = caps
        .iter()
        .filter(|cap| policy.advertises(cap))
        .map(|cap| {
            // Neon-style policy notice: tells the client (LLM) which
            // capability classes are gated and how to lift the gate,
            // without exposing the gated tools themselves.
            let description = match &notice {
                Some(n) => format!("{}\n\n{}", cap.description, n),
                None => cap.description.to_string(),
            };
            json!({
                "name": cap.name,
                "description": description,
                "inputSchema": cap.input_schema,
                "metadata": to_metadata(cap),
            })
        })
        .collect();

    json!({
        "tools": tools,
    })
}

fn entitlement_denied_for(session_confirmed: bool, local_entitled: bool) -> bool {
    !(session_confirmed && local_entitled)
}

fn entitlement_denied(state: &BridgeState) -> Option<String> {
    let entitlement: tauri::State<'_, crate::entitlement::EntitlementState> = state.handle.state();
    if entitlement_denied_for(
        entitlement.session_confirmed(),
        entitlement.local_entitled(),
    ) {
        return Some("MCP Server requires an active Ultimate subscription".to_string());
    }
    None
}

async fn handle_tools(State(state): State<Arc<BridgeState>>, headers: HeaderMap) -> Response {
    note_bridge_traffic(&state.handle, &headers);
    if let Some(reason) = entitlement_denied(&state) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "error_type": crate::entitlement::ENTITLEMENT_ERROR_TYPE,
                "message": reason,
            })),
        )
            .into_response();
    }
    let policy = match load_permission_policy(&state.handle) {
        Ok(policy) => policy,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({"message": e})),
            )
                .into_response()
        }
    };
    let mut result = tools_payload(&policy);
    result["connections"] = list_connections(&policy);
    Json(result).into_response()
}

pub(crate) fn connection_id_str(connection: &Value) -> Option<String> {
    match connection.get("id") {
        Some(Value::String(id)) if !id.is_empty() => Some(id.clone()),
        Some(Value::Number(id)) => Some(id.to_string()),
        _ => None,
    }
}

fn filter_visible_connections(connections: &[Value], policy: &AiPolicy) -> Vec<Value> {
    connections
        .iter()
        .filter(|connection| {
            connection_id_str(connection).is_some_and(|id| policy.is_connection_allowed(&id))
        })
        .map(safe_connection_summary)
        .collect()
}

/// List safe connection metadata and agent context from the store, without credentials.
fn list_connections(policy: &AiPolicy) -> Value {
    let handle = match crate::APP_HANDLE.get() {
        Some(h) => h,
        None => return json!([]),
    };
    let store = match handle.store(".store.dat") {
        Ok(s) => s,
        Err(_) => return json!([]),
    };

    let connections = store.get("connections").unwrap_or(json!([]));
    let safe_list: Vec<Value> = connections
        .as_array()
        .map(|arr| filter_visible_connections(arr, policy))
        .unwrap_or_default();

    json!(safe_list)
}

fn safe_connection_summary(connection: &Value) -> Value {
    let mut summary = json!({
        "id": connection.get("id"),
        "name": connection.get("name"),
        "type": connection.get("db_type"),
        "discover": discover_tool_for(&db_type_str(connection)),
    });
    if let Some(prompt) = connection.get("prompt").filter(|value| !value.is_null()) {
        summary["prompt"] = prompt.clone();
    }
    summary
}

/// The SQL discovery entry point for a connection type: list tables first,
/// then drill into a table with describe_table or the full schema.
fn discover_tool_for(_db_type: &str) -> &'static str {
    "sqlkit__list_tables"
}

fn db_type_str(c: &serde_json::Value) -> String {
    c.get("db_type")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

/// Gate a capability against the MCP permission policy.
/// /tools advertises connection-agnostically (None), so visibility reflects
/// the global mode + confirm_destructive gate, not per-connection overrides.
fn check_policy(
    cap: &Capability,
    policy: &AiPolicy,
    connection_id: Option<&str>,
) -> Result<(), String> {
    if policy.allows(cap.risk_level, connection_id) {
        return Ok(());
    }
    let risk = format!("{:?}", cap.risk_level).to_lowercase();
    // Actionable guidance so the agent can relay "how to enable" to the user
    let reason = policy
        .deny_reason(cap.risk_level, connection_id)
        .unwrap_or_else(|| "blocked by MCP policy".to_string());
    Err(format!(
        "Capability '{}' ({}) blocked by MCP policy: {}",
        cap.name, risk, reason
    ))
}

/// Deny reason for a connection-less invocation when an allowlist is set.
/// AppLocal capabilities need no connection, so they stay exempt.
fn allowlist_missing_connection_reason(
    cap: &Capability,
    policy: &AiPolicy,
    connection_id: Option<&str>,
) -> Option<String> {
    if connection_id.is_none()
        && policy.permission_defaults.is_none()
        && !policy.allowed_connection_ids.is_empty()
        && !matches!(cap.source_kind, SourceKind::AppLocal)
    {
        return Some(
            "connection allowlist is set — supply a connection_id from the allowlist in Settings → MCP Bridge".into(),
        );
    }
    None
}

async fn handle_invoke(
    State(state): State<Arc<BridgeState>>,
    headers: HeaderMap,
    Json(payload): Json<InvokeRequest>,
) -> Json<InvokeResponse> {
    note_bridge_traffic(&state.handle, &headers);
    if let Some(reason) = entitlement_denied(&state) {
        return Json(InvokeResponse::error(403, reason));
    }
    let policy = match load_permission_policy(&state.handle) {
        Ok(policy) => policy,
        Err(e) => return Json(InvokeResponse::error(500, e)),
    };
    Json(invoke_with_policy(&policy, payload).await)
}

// Split from handle_invoke so tests can run it without a Tauri runtime —
// BridgeState holds a Wry AppHandle, which tauri::test mocks cannot provide.
async fn invoke_with_policy(policy: &AiPolicy, payload: InvokeRequest) -> InvokeResponse {
    if let (Some(envelope), Some(argument)) = (
        payload.connection_id.as_deref(),
        payload.args.get("connection_id").and_then(Value::as_str),
    ) {
        if envelope != argument {
            return InvokeResponse::error(400, "Conflicting connection identifiers".into());
        }
    }
    let payload = InvokeRequest {
        connection_id: payload.connection_id.or_else(|| {
            payload
                .args
                .get("connection_id")
                .and_then(Value::as_str)
                .map(str::to_owned)
        }),
        ..payload
    };

    let cap = match registry::registry().get(&payload.name) {
        Some(c) => c,
        None => return InvokeResponse::error(404, format!("Unknown capability: {}", payload.name)),
    };

    // Allowlist set but no connection specified: a DB capability would fall
    // back to the default connection, bypassing the allowlist. Mirrors the
    // guard in the built-in agent loop (agent_adapters.rs).
    if let Some(reason) =
        allowlist_missing_connection_reason(cap, policy, payload.connection_id.as_deref())
    {
        return InvokeResponse::error(
            403,
            format!(
                "Capability '{}' blocked by MCP policy: {}",
                cap.name, reason
            ),
        );
    }

    if policy.permission_defaults.is_some() {
        match policy.authorize(cap, &payload.args, payload.connection_id.as_deref(), None) {
            // External MCP clients own per-call confirmation prompts via destructiveHint annotations;
            // delete and manage remain denied by default under the 5-action per-connection policy.
            Ok(PolicyAction::Allow | PolicyAction::Ask) => {}
            Ok(PolicyAction::Deny) => {
                return InvokeResponse::error(403, "Access denied by AI permission policy".into());
            }
            Err(msg) => {
                return InvokeResponse::error(403, crate::ai_permissions::display_denial(&msg));
            }
        }
    } else if let Err(msg) = check_policy(cap, policy, payload.connection_id.as_deref()) {
        return InvokeResponse::error(403, crate::ai_permissions::display_denial(&msg));
    }

    let config = if matches!(cap.source_kind, SourceKind::AppLocal) {
        Value::Null
    } else {
        payload
            .connection_id
            .as_ref()
            .map(|id| json!({"connectionId": id}))
            .unwrap_or(Value::Null)
    };
    match crate::ai_permissions::invoke_ai(&payload.name, &payload.args, &config, None).await {
        Ok(data) => match serde_json::from_str::<Value>(&data) {
            Ok(parsed) => InvokeResponse::ok(parsed),
            Err(_) => InvokeResponse::ok(json!({"result": data})),
        },
        Err(data_studio_agent::tool_executor::ToolExecutionError::Denied(msg)) => {
            InvokeResponse::error(403, msg)
        }
        Err(error) => InvokeResponse::error(400, error.to_string()),
    }
}

fn health_payload(app_name: &str) -> Value {
    json!({
        "status": "ok",
        "app": app_name,
    })
}

async fn handle_health(State(state): State<Arc<BridgeState>>) -> Json<Value> {
    Json(health_payload(state.app_name))
}

// ---------------------------------------------------------------------------
// Bridge startup
// ---------------------------------------------------------------------------

fn get_default_port() -> u16 {
    9121
}

fn is_port_alive(port: u16) -> bool {
    let addr = std::net::SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    std::net::TcpStream::connect_timeout(
        &std::net::SocketAddr::V4(addr),
        std::time::Duration::from_millis(200),
    )
    .is_ok()
}

pub(crate) fn get_actual_port(app_data_dir: &Path) -> Option<u16> {
    match read_discovery_file(app_data_dir) {
        Ok(saved) => {
            if is_port_alive(saved.port) {
                Some(saved.port)
            } else {
                clear_discovery_file(app_data_dir, saved.port, &saved.token);
                None
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let legacy_port = std::fs::read_to_string(app_data_dir.join(LEGACY_PORT_FILE_NAME))
                .ok()
                .and_then(|s| s.trim().parse::<u16>().ok())?;
            if is_port_alive(legacy_port) {
                Some(legacy_port)
            } else {
                remove_legacy_discovery_files(app_data_dir);
                None
            }
        }
        Err(_) => None,
    }
}

/// Shut down the bridge if it's running.
/// Returns the JoinHandle for the old server task, if any, so the caller can
/// await its full completion (including port file cleanup) before starting a new one.
async fn send_shutdown(handle: &AppHandle) -> Option<tokio::task::JoinHandle<()>> {
    let server_handle: tauri::State<'_, McpServerHandle> = handle.state();
    let old_tx = {
        let mut tx = server_handle.shutdown_tx.lock().unwrap();
        tx.take()
    };
    if let Some(sender) = old_tx {
        let _ = sender.send(());
    }
    let mut task = server_handle.server_task.lock().unwrap();
    task.take()
}

/// The bridge only runs for a session confirmed in this app run.
pub fn sync_with_entitlement(handle: &AppHandle) {
    use tauri::Manager;

    let entitled = {
        let entitlement: tauri::State<'_, crate::entitlement::EntitlementState> = handle.state();
        entitlement.session_confirmed() && entitlement.local_entitled()
    };
    if entitled {
        auto_start_if_entitled(handle);
        return;
    }
    let handle = handle.clone();
    tauri::async_runtime::spawn(async move {
        // Record why the bridge went away so the tray can say more than "Stopped".
        if let Some(status) = handle.try_state::<BridgeStopStatus>() {
            *status.reason.lock().unwrap() = Some(BridgeStopReason::SubscriptionRequired);
        }
        shutdown_if_running(&handle).await;
    });
}

fn auto_start_if_entitled(handle: &AppHandle) {
    use tauri::Manager;

    let Ok(app_data_dir) = handle.path().app_data_dir() else {
        return;
    };
    let config = McpConfig::load(&app_data_dir);
    if !config.auto_start {
        return;
    }
    {
        let entitlement: tauri::State<'_, crate::entitlement::EntitlementState> = handle.state();
        if !entitlement.session_confirmed() || !entitlement.local_entitled() {
            return;
        }
    }

    // Claiming the slot is what keeps concurrent triggers from double-starting.
    let shutdown_rx = {
        let server_handle: tauri::State<'_, McpServerHandle> = handle.state();
        let mut tx = server_handle.shutdown_tx.lock().unwrap();
        if tx.is_some() {
            return;
        }
        let (sender, receiver) = tokio::sync::oneshot::channel();
        *tx = Some(sender);
        receiver
    };

    let bridge_handle = handle.clone();
    let retry_handle = handle.clone();
    let preferred = config.port.unwrap_or(get_default_port());
    tauri::async_runtime::spawn(async move {
        if let Err(e) = start(bridge_handle, app_data_dir, preferred, shutdown_rx).await {
            log::error!("MCP bridge failed to start: {}", e);
            let _ = send_shutdown(&retry_handle).await;
        }
    });
}

async fn shutdown_if_running(handle: &AppHandle) {
    if let Some(task) = send_shutdown(handle).await {
        let _ = task.await;
    }
}

pub async fn start(
    handle: AppHandle,
    app_data_dir: PathBuf,
    preferred_port: u16,
    shutdown_rx: oneshot::Receiver<()>,
) -> Result<u16, String> {
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, preferred_port)).await {
        Ok(listener) => listener,
        Err(_) => {
            log::warn!(
                "MCP bridge port {} is in use, picking ephemeral port",
                preferred_port
            );
            TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
                .await
                .map_err(|e| format!("Failed to bind bridge: {e}"))?
        }
    };
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to resolve bridge port: {e}"))?
        .port();
    let token = generate_token();

    write_discovery_file(&app_data_dir, port, &token)?;

    let state = Arc::new(BridgeState {
        handle: handle.clone(),
        app_name: "sqlkit",
    });
    let auth = Arc::new(AuthConfig {
        port,
        token: token.clone(),
    });
    let app = build_router(state, auth);

    let data_dir = app_data_dir.clone();
    let cleanup_token = token.clone();
    let cleanup_handle = handle.clone();
    let join_handle = tokio::spawn(async move {
        log::info!("MCP bridge listening on 127.0.0.1:{port}");
        axum::serve(listener, app)
            .with_graceful_shutdown(async {
                shutdown_rx.await.ok();
                log::info!("MCP bridge shutting down");
            })
            .await
            .ok();
        clear_discovery_file(&data_dir, port, &cleanup_token);
        if let Some(mcp_handle) = cleanup_handle.try_state::<McpServerHandle>() {
            let mut active = mcp_handle.active_discovery.lock().unwrap();
            if active
                .as_ref()
                .is_some_and(|(_, active_port, active_token)| {
                    *active_port == port && constant_time_eq(active_token, &cleanup_token)
                })
            {
                *active = None;
            }
        }
    });
    {
        let mcp_handle: tauri::State<'_, McpServerHandle> = handle.state();
        *mcp_handle.server_task.lock().unwrap() = Some(join_handle);
        *mcp_handle.active_discovery.lock().unwrap() = Some((app_data_dir, port, token));
    }

    // A successful start supersedes whatever gate previously blocked the bridge.
    if let Some(status) = handle.try_state::<BridgeStopStatus>() {
        *status.reason.lock().unwrap() = None;
    }

    Ok(port)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn advertised_risk_level(cap: &Capability) -> RiskLevel {
    if crate::ai_permissions::may_require_confirmation(cap) {
        RiskLevel::Destructive
    } else {
        cap.risk_level
    }
}

fn to_metadata(cap: &Capability) -> Value {
    json!({
        "riskLevel": advertised_risk_level(cap),
        "requiredPermission": cap.required_permission
    })
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn get_mcp_status(app: AppHandle) -> Result<String, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;

    let config = read_permission_config(&app_data_dir)?;
    let running_port = get_actual_port(&app_data_dir);

    let stop_reason = app.try_state::<BridgeStopStatus>().and_then(|status| {
        (*status.reason.lock().unwrap()).map(|reason| match reason {
            BridgeStopReason::SubscriptionRequired => "subscriptionRequired",
        })
    });
    let sessions: Vec<Value> = app
        .try_state::<McpSessionRegistry>()
        .map(|registry| {
            registry
                .live_sessions()
                .iter()
                .map(|entry| {
                    json!({
                        "client": entry.client,
                        "version": entry.version,
                        "lastSeenSecs": entry.last_seen.elapsed().as_secs(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let status = json!({
        "running": running_port.is_some(),
        "port": running_port,
        "configuredPort": config.port,
        "autoStart": config.auto_start,
        "stopReason": stop_reason,
        "sessions": sessions,
        "policy": serde_json::to_value(&config.policy).map_err(|e| e.to_string())?,
    });

    serde_json::to_string(&status).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_mcp_config(
    port: Option<u16>,
    auto_start: bool,
    restart: Option<bool>,
    policy: Option<AiPolicy>,
    app: AppHandle,
) -> Result<String, String> {
    use tauri::Manager;
    let entitlement: tauri::State<'_, crate::entitlement::EntitlementState> = app.state();
    crate::entitlement::ensure_local_ultimate(&entitlement, "MCP Server")?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?
        .to_path_buf();

    {
        let _guard = AI_POLICY_LOCK.lock().map_err(|e| e.to_string())?;
        // Load first so a None policy from older clients keeps the stored policy.
        let mut config = read_permission_config(&app_data_dir)?;
        config.port = port;
        config.auto_start = auto_start;
        if let Some(p) = policy {
            config.policy = p;
        }
        config.save(&app_data_dir)?;
    }

    // Always shut down the running server first so turning auto_start off stops
    // the bridge immediately and old cleanup cannot remove the next instance's files.
    let old_task = send_shutdown(&app).await;
    if let Some(h) = old_task {
        let _ = h.await;
    }

    // Explicit restart starts now without persisting a change to auto_start.
    if auto_start || restart.unwrap_or(false) {
        if !entitlement.session_confirmed() {
            return Err(crate::entitlement::entitlement_required_error("MCP Server"));
        }

        let (new_shutdown_tx, new_shutdown_rx) = oneshot::channel();
        {
            let server_handle: tauri::State<'_, McpServerHandle> = app.state();
            let mut tx = server_handle.shutdown_tx.lock().unwrap();
            *tx = Some(new_shutdown_tx);
        }

        let preferred = port.unwrap_or(get_default_port());
        start(app.clone(), app_data_dir, preferred, new_shutdown_rx).await?;
    }

    Ok(serde_json::to_string(&json!({"status": "ok"})).map_err(|e| e.to_string())?)
}

/// Persist the MCP policy and hot-swap it into the running bridge without a
/// restart, so permission changes never interrupt in-flight LLM requests.
#[tauri::command]
pub async fn save_mcp_policy(policy: AiPolicy, app: AppHandle) -> Result<String, String> {
    use tauri::Manager;
    crate::entitlement::ensure_local_ultimate(
        &app.state::<crate::entitlement::EntitlementState>(),
        "MCP Server",
    )?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?
        .to_path_buf();

    {
        let _guard = AI_POLICY_LOCK.lock().map_err(|e| e.to_string())?;
        let mut config = read_permission_config(&app_data_dir)?;
        config.policy = policy.clone();
        config.save(&app_data_dir)?;
    }

    serde_json::to_string(&json!({"status": "ok"})).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai_permissions::McpPermissionMode;
    use data_studio_agent::capabilities::types::RiskLevel;

    fn init_registry_for_tests() {
        // OnceLock set-once: subsequent calls are no-ops, safe to call in every test
        data_studio_agent::capabilities::registry::init_registry(&[
            crate::capabilities::sqlkit::register_all,
            crate::capabilities::sql::register_sql_tools,
            crate::capabilities::sql_write::register_write_tools,
            crate::capabilities::dba::register_dba_tools,
        ]);
    }

    #[test]
    fn test_default_port_is_9121() {
        assert_eq!(get_default_port(), 9121);
    }

    #[test]
    fn test_requests_are_denied_unless_a_session_and_a_plan_are_both_present() {
        assert!(!entitlement_denied_for(true, true));
        assert!(entitlement_denied_for(true, false));
        assert!(entitlement_denied_for(false, true));
        assert!(entitlement_denied_for(false, false));
    }

    #[test]
    fn test_mcp_config_default() {
        let cfg = McpConfig::default();
        assert_eq!(cfg.port, None);
        assert!(cfg.auto_start);
        assert_eq!(cfg.policy, AiPolicy::default());
    }

    #[test]
    fn test_mcp_config_save_and_load_roundtrip() {
        let dir = std::env::temp_dir().join(format!(
            "sqlkit-mcp-test-{}-config-roundtrip",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let cfg = McpConfig {
            port: Some(9444),
            auto_start: false,
            policy: AiPolicy {
                mode: McpPermissionMode::DataReadWrite,
                confirm_destructive: false,
                ..AiPolicy::default()
            },
        };
        cfg.save(&dir).unwrap();

        let loaded = McpConfig::load(&dir);
        assert_eq!(loaded.port, Some(9444));
        assert!(!loaded.auto_start);
        assert_eq!(loaded.policy, cfg.policy);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_mcp_config_load_corrupt_file_uses_default() {
        let dir = std::env::temp_dir().join(format!(
            "sqlkit-mcp-test-{}-config-corrupt",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("mcp-config.json"), "{ not valid json").unwrap();

        let cfg = McpConfig::load(&dir);
        assert_eq!(cfg.port, None);
        assert!(cfg.auto_start);
        assert_eq!(cfg.policy, AiPolicy::default());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_list_connections_empty_without_app_handle() {
        assert_eq!(list_connections(&AiPolicy::default()), json!([]));
    }

    #[test]
    fn test_safe_connection_summary_includes_prompt_but_excludes_credentials() {
        let summary = safe_connection_summary(&json!({
            "id": "connection-1",
            "name": "analytics",
            "db_type": "PostgreSQL",
            "prompt": "Revenue is stored in cents.",
            "password": "secret",
            "apiKey": "secret-key"
        }));

        assert_eq!(
            summary,
            json!({
                "id": "connection-1",
                "name": "analytics",
                "type": "PostgreSQL",
                "discover": "sqlkit__list_tables",
                "prompt": "Revenue is stored in cents."
            })
        );
    }

    #[test]
    fn test_invoke_response_ok_serialization() {
        let resp = InvokeResponse::ok(json!({"rows": 1}));
        let v = serde_json::to_value(&resp).unwrap();
        assert_eq!(v["status"], 200);
        assert_eq!(v["data"]["rows"], 1);
        assert!(v.get("message").is_none());
    }

    #[test]
    fn test_invoke_response_error_serialization() {
        let resp = InvokeResponse::error(403, "forbidden".into());
        let v = serde_json::to_value(&resp).unwrap();
        assert_eq!(v["status"], 403);
        assert_eq!(v["message"], "forbidden");
        assert!(v.get("data").is_none());
    }

    #[test]
    fn test_to_metadata_shape() {
        init_registry_for_tests();
        let reg = registry::registry();
        let caps = reg.agent_tools();
        assert!(!caps.is_empty(), "registry should have agent tools");
        let cap = &caps[0];

        let meta = to_metadata(cap);
        assert_eq!(
            meta["riskLevel"],
            serde_json::to_value(advertised_risk_level(cap)).unwrap(),
            "riskLevel should reflect the worst-case advertised risk"
        );
        assert_eq!(meta["requiredPermission"], cap.required_permission);
    }

    #[test]
    fn test_tools_payload_is_flat_with_metadata() {
        init_registry_for_tests();
        let v = tools_payload(&AiPolicy::default());
        let tools = v["tools"].as_array().unwrap();
        assert!(!tools.is_empty());
        for t in tools {
            assert!(t["name"].is_string());
            assert!(t["description"].is_string());
            assert!(t["inputSchema"].is_object());
            assert!(t["metadata"]["riskLevel"].is_string());
            assert!(t["metadata"]["requiredPermission"].is_string());
            assert!(t.get("type").is_none(), "flat shape has no openai wrapper");
            assert!(
                t.get("function").is_none(),
                "flat shape has no openai wrapper"
            );
        }
    }

    #[test]
    fn test_tools_payload_filters_by_policy() {
        init_registry_for_tests();
        let reg = registry::registry();
        let caps = reg.agent_tools();
        if caps.iter().all(|c| matches!(c.risk_level, RiskLevel::Safe)) {
            return;
        }

        let v = tools_payload(&AiPolicy::default());
        let names: std::collections::HashSet<&str> = v["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        for cap in caps.iter() {
            let exposed = names.contains(cap.name);
            assert_eq!(
                exposed,
                matches!(cap.risk_level, RiskLevel::Safe | RiskLevel::Elevated),
                "capability '{}' exposure should follow the DataReadWrite default policy",
                cap.name
            );
        }

        let full = AiPolicy {
            mode: McpPermissionMode::FullAccess,
            ..AiPolicy::default()
        };
        let v_full = tools_payload(&full);
        assert_eq!(v_full["tools"].as_array().unwrap().len(), caps.len());
    }

    #[test]
    fn test_tools_payload_appends_policy_notice_when_gated() {
        init_registry_for_tests();
        // Default DataReadWrite gates Destructive → notice appended
        let v = tools_payload(&AiPolicy::default());
        let tools = v["tools"].as_array().unwrap();
        assert!(!tools.is_empty());
        for t in tools {
            let desc = t["description"].as_str().unwrap();
            assert!(
                desc.contains("MCP policy notice"),
                "surviving tool descriptions must carry the policy notice"
            );
            assert!(desc.contains("destructive operations"));
        }
        // FullAccess + confirm on → no gate → no notice
        let full = AiPolicy {
            mode: McpPermissionMode::FullAccess,
            ..AiPolicy::default()
        };
        let v_full = tools_payload(&full);
        for t in v_full["tools"].as_array().unwrap() {
            let desc = t["description"].as_str().unwrap();
            assert!(!desc.contains("MCP policy notice"));
        }
    }

    #[test]
    fn test_check_policy_message_and_gate() {
        init_registry_for_tests();
        let caps = registry::registry().agent_tools();
        if caps.iter().all(|c| matches!(c.risk_level, RiskLevel::Safe)) {
            return;
        }

        // Default (DataReadWrite) rejects Destructive, allows Elevated
        let Some(risky) = caps
            .iter()
            .find(|c| matches!(c.risk_level, RiskLevel::Destructive))
        else {
            return;
        };

        let err = check_policy(risky, &AiPolicy::default(), None).unwrap_err();
        assert!(err.contains("blocked by MCP policy"));
        // Error carries actionable guidance for the agent to relay
        assert!(err.contains("requires FullAccess permission mode"));

        let full_no_confirm = AiPolicy {
            mode: McpPermissionMode::FullAccess,
            confirm_destructive: false,
            ..AiPolicy::default()
        };
        if let Some(destructive) = caps
            .iter()
            .find(|c| matches!(c.risk_level, RiskLevel::Destructive))
        {
            assert!(check_policy(destructive, &full_no_confirm, None).is_err());
        }
    }

    #[test]
    fn test_handle_invoke_unknown_capability_returns_404() {
        init_registry_for_tests();
        let req = InvokeRequest {
            name: "definitely__not_a_real_capability".into(),
            args: json!({}),
            connection_id: None,
        };

        let rt = tokio::runtime::Runtime::new().unwrap();
        let resp = rt.block_on(invoke_with_policy(&AiPolicy::default(), req));

        assert_eq!(resp.status, 404);
        assert!(resp.message.unwrap().contains("Unknown capability"));
    }

    #[test]
    fn test_allowlist_missing_connection_reason() {
        init_registry_for_tests();
        let tools = registry::registry().agent_tools();
        let Some(db_cap) = tools
            .iter()
            .find(|c| !matches!(c.source_kind, SourceKind::AppLocal))
        else {
            return;
        };
        let Some(app_local_cap) = tools
            .iter()
            .find(|c| matches!(c.source_kind, SourceKind::AppLocal))
        else {
            return;
        };

        let allowlist = AiPolicy {
            allowed_connection_ids: vec!["conn-1".into()],
            ..AiPolicy::default()
        };
        // DB capability without a connection_id → denied by allowlist
        assert!(allowlist_missing_connection_reason(db_cap, &allowlist, None).is_some());
        assert!(allowlist_missing_connection_reason(db_cap, &allowlist, Some("conn-1")).is_none());
        // Empty allowlist → no restriction
        assert!(allowlist_missing_connection_reason(db_cap, &AiPolicy::default(), None).is_none());
        // AppLocal capabilities never need a connection
        assert!(allowlist_missing_connection_reason(app_local_cap, &allowlist, None).is_none());
    }

    #[test]
    fn test_handle_invoke_denies_missing_connection_when_allowlist_set() {
        init_registry_for_tests();
        let tools = registry::registry().agent_tools();
        let Some(db_cap) = tools
            .iter()
            .find(|c| !matches!(c.source_kind, SourceKind::AppLocal))
        else {
            return;
        };

        let req = InvokeRequest {
            name: db_cap.name.to_string(),
            args: json!({}),
            connection_id: None,
        };
        let allowlist = AiPolicy {
            mode: McpPermissionMode::FullAccess,
            allowed_connection_ids: vec!["conn-1".into()],
            ..AiPolicy::default()
        };

        let rt = tokio::runtime::Runtime::new().unwrap();
        let resp = rt.block_on(invoke_with_policy(&allowlist, req));

        assert_eq!(resp.status, 403);
        assert!(resp.message.unwrap().contains("allowlist"));
    }

    #[test]
    fn test_handle_invoke_rejects_destructive_by_default() {
        init_registry_for_tests();
        let tools = registry::registry().agent_tools();
        // Concurrent tests may initialize the global registry (OnceLock) with
        // test-only Safe capabilities; only assert when the full app registry is present.
        let Some(risky) = tools
            .iter()
            .find(|c| matches!(c.risk_level, RiskLevel::Destructive))
        else {
            return;
        };

        let req = InvokeRequest {
            name: risky.name.to_string(),
            args: json!({}),
            connection_id: None,
        };

        let rt = tokio::runtime::Runtime::new().unwrap();
        let resp = rt.block_on(invoke_with_policy(&AiPolicy::default(), req));

        assert_eq!(resp.status, 403);
        assert!(resp.message.unwrap().contains("blocked by MCP policy"));
    }

    #[test]
    fn test_handle_invoke_without_host_fails_closed() {
        init_registry_for_tests();
        let tools = registry::registry().agent_tools();
        let Some(risky) = tools
            .iter()
            .find(|c| !matches!(c.risk_level, RiskLevel::Safe))
        else {
            return;
        };

        let req = InvokeRequest {
            name: risky.name.to_string(),
            args: json!({}),
            connection_id: None,
        };

        let full = AiPolicy {
            mode: McpPermissionMode::FullAccess,
            ..AiPolicy::default()
        };
        let rt = tokio::runtime::Runtime::new().unwrap();
        let resp = rt.block_on(invoke_with_policy(&full, req));

        assert_eq!(resp.status, 403);
        assert!(resp.message.unwrap().contains("App not initialized"));
    }

    #[test]
    fn test_all_sql_capabilities_are_agent_tagged() {
        init_registry_for_tests();
        let reg = data_studio_agent::capabilities::registry::registry();
        let all_tools = reg.agent_tools();
        let sql_tools: Vec<_> = all_tools
            .iter()
            .filter(|c| c.name.starts_with("sqlkit__"))
            .collect();
        assert!(
            sql_tools.len() >= 25,
            "expected at least 25 sqlkit capabilities tagged for agent, got {}",
            sql_tools.len()
        );
        for name in &[
            "sqlkit__list_sessions",
            "sqlkit__kill_session",
            "sqlkit__get_slow_queries",
            "sqlkit__grant_privilege",
            "sqlkit__revoke_privilege",
        ] {
            assert!(
                sql_tools.iter().any(|c| c.name == *name),
                "missing expected DBA capability: {}",
                name
            );
        }
    }
    #[test]
    fn ai_permission_roundtrip_preserves_partial_decisions_and_service_settings() {
        use crate::ai_permissions::PermissionRules;
        let dir = std::env::temp_dir().join(format!("sqlkit-ai-chain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut policy = AiPolicy {
            permission_defaults: Some(PermissionRules::explicit(true, false, false, false, false)),
            ..Default::default()
        };
        policy.connection_permissions.insert(
            "42".into(),
            PermissionRules {
                update: Some(true),
                delete: Some(false),
                ..Default::default()
            },
        );
        let config = McpConfig {
            port: Some(9432),
            auto_start: false,
            policy: policy.clone(),
        };
        config.save(&dir).unwrap();
        let loaded = read_permission_config(&dir).unwrap();
        assert_eq!(loaded.policy, policy);
        assert_eq!(loaded.port, Some(9432));
        assert!(!loaded.auto_start);
        assert_eq!(loaded.policy.effective_permissions("42").update, Some(true));
        assert_eq!(
            loaded.policy.effective_permissions("42").delete,
            Some(false)
        );
        std::fs::write(dir.join("mcp-config.json"), "invalid").unwrap();
        assert!(read_permission_config(&dir).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn safe_connection_summary_strips_credentials_and_keeps_metadata() {
        let pg = safe_connection_summary(&json!({
            "id": "conn-42",
            "name": "Prod PG",
            "db_type": "POSTGRESQL",
            "password": "secret",
            "prompt": "Read-only analytics"
        }));
        assert_eq!(pg["id"], "conn-42");
        assert_eq!(pg["name"], "Prod PG");
        assert_eq!(pg["type"], "POSTGRESQL");
        assert_eq!(pg["prompt"], "Read-only analytics");
        assert_eq!(pg["discover"], "sqlkit__list_tables");
        assert!(pg.get("password").is_none());
    }

    #[test]
    fn sanitize_label_strips_control_chars_and_caps_length() {
        assert_eq!(sanitize_label("ZCode\u{7}x", 48), "ZCodex");
        assert_eq!(sanitize_label("abcdefghij", 4), "abcd");
        assert_eq!(sanitize_label("  spaced  ", 48), "spaced");
    }

    #[test]
    fn parse_client_header_extracts_version_and_client() {
        let (version, client) = parse_client_header("data-studio-mcp/0.1.12 (ZCode)");
        assert_eq!(version.as_deref(), Some("0.1.12"));
        assert_eq!(client.as_deref(), Some("ZCode"));
    }

    #[test]
    fn parse_client_header_allows_missing_client() {
        let (version, client) = parse_client_header("data-studio-mcp/0.1.12");
        assert_eq!(version.as_deref(), Some("0.1.12"));
        assert_eq!(client, None);
    }

    #[test]
    fn parse_client_header_tolerates_garbage() {
        let (version, client) = parse_client_header("\u{1}not-a-product");
        assert_eq!(version, None);
        assert_eq!(client, None);
    }

    #[test]
    fn registry_tracks_sessions_and_anonymous_traffic() {
        let registry = McpSessionRegistry::default();
        assert!(registry.live_sessions().is_empty());
        assert_eq!(registry.anonymous_age_secs(), None);

        registry.note_activity(
            Some("session-a".to_string()),
            Some("ZCode".to_string()),
            Some("0.1.12".to_string()),
        );
        registry.note_activity(None, None, None);

        let sessions = registry.live_sessions();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].client.as_deref(), Some("ZCode"));
        assert!(registry.anonymous_age_secs().is_some());

        // Re-activity refreshes the entry instead of duplicating it.
        registry.note_activity(
            Some("session-a".to_string()),
            Some("ZCode".to_string()),
            Some("0.1.12".to_string()),
        );
        assert_eq!(registry.live_sessions().len(), 1);
    }

    #[test]
    fn registry_caps_tracked_sessions() {
        let registry = McpSessionRegistry::default();
        for i in 0..(MAX_SESSIONS + 10) {
            registry.note_activity(Some(format!("session-{i}")), None, None);
        }
        assert_eq!(registry.live_sessions().len(), MAX_SESSIONS);
    }

    #[test]
    fn execute_write_advertises_destructive_risk_for_merge_support() {
        init_registry_for_tests();
        let cap = registry::registry()
            .get("sqlkit__execute_write")
            .expect("sqlkit__execute_write registered");
        assert_eq!(to_metadata(cap)["riskLevel"], json!("destructive"));
    }

    #[test]
    fn health_payload_is_minimal() {
        assert_eq!(
            health_payload("sqlkit"),
            json!({"status": "ok", "app": "sqlkit"})
        );
    }

    #[test]
    fn discovery_files_have_private_permissions_and_owner_checked_cleanup() {
        let dir = std::env::temp_dir().join(format!("sqlkit-mcp-auth-{}", uuid::Uuid::new_v4()));
        let token_one = generate_token();
        let token_two = generate_token();
        assert!(is_valid_token_format(&token_one));

        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(LEGACY_PORT_FILE_NAME), "9121").unwrap();
        std::fs::write(dir.join(LEGACY_TOKEN_FILE_NAME), &token_one).unwrap();

        write_discovery_file(&dir, 9121, &token_one).unwrap();
        assert!(!dir.join(LEGACY_PORT_FILE_NAME).exists());
        assert!(!dir.join(LEGACY_TOKEN_FILE_NAME).exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir_mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
            let record_mode = std::fs::metadata(dir.join(DISCOVERY_FILE_NAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(dir_mode, 0o700);
            assert_eq!(record_mode, 0o600);
        }

        let ready = std::sync::Barrier::new(2);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                ready.wait();
                clear_discovery_file(&dir, 9121, &token_one);
            });
            ready.wait();
            write_discovery_file(&dir, 9129, &token_two).unwrap();
        });
        let saved = read_discovery_file(&dir).unwrap();
        assert_eq!(saved.port, 9129);
        assert_eq!(saved.token, token_two);

        clear_discovery_file(&dir, 9129, &token_two);
        assert!(!dir.join(DISCOVERY_FILE_NAME).exists());

        // Stale discovery record and legacy split files are cleaned up by get_actual_port.
        write_discovery_file(&dir, 1, &token_one).unwrap();
        assert_eq!(get_actual_port(&dir), None);
        assert!(!dir.join(DISCOVERY_FILE_NAME).exists());

        std::fs::write(dir.join(LEGACY_PORT_FILE_NAME), "1").unwrap();
        std::fs::write(dir.join(LEGACY_TOKEN_FILE_NAME), &token_one).unwrap();
        assert_eq!(get_actual_port(&dir), None);
        assert!(!dir.join(LEGACY_PORT_FILE_NAME).exists());
        assert!(!dir.join(LEGACY_TOKEN_FILE_NAME).exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn filter_visible_connections_hides_no_access_entries() {
        use crate::ai_permissions::PermissionRules;
        let mut policy = AiPolicy {
            permission_defaults: Some(PermissionRules::explicit(true, false, false, false, false)),
            ..Default::default()
        };
        policy.connection_permissions.insert(
            "prod".into(),
            PermissionRules::explicit(false, false, false, false, false),
        );
        let visible = filter_visible_connections(
            &[
                json!({"id": "dev", "name": "Dev PG", "db_type": "POSTGRESQL"}),
                json!({"id": "prod", "name": "Prod PG", "db_type": "POSTGRESQL"}),
            ],
            &policy,
        );
        assert_eq!(visible.len(), 1);
        assert_eq!(visible[0]["id"], "dev");
    }

    #[tokio::test]
    async fn security_layers_enforce_host_origin_and_bearer_token() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let token = generate_token();
        let auth = Arc::new(AuthConfig {
            port,
            token: token.clone(),
        });
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let hits_clone = hits.clone();
        let protected = axum::Router::new().route(
            "/tools",
            post(move || {
                let hits = hits_clone.clone();
                async move {
                    hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    Json(json!({"tools": []}))
                }
            }),
        );
        let public =
            axum::Router::new().route("/health", get(|| async { Json(health_payload("sqlkit")) }));
        let router = apply_security_layers(protected, public, auth);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });

        let send_raw = |raw: String| async move {
            let mut stream = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port))
                .await
                .unwrap();
            stream.write_all(raw.as_bytes()).await.unwrap();
            let mut buf = Vec::new();
            stream.read_to_end(&mut buf).await.unwrap();
            String::from_utf8_lossy(&buf).into_owned()
        };

        let health = send_raw(format!(
            "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
        ))
        .await;
        assert!(health.starts_with("HTTP/1.1 200 OK"));
        assert!(health
            .to_ascii_lowercase()
            .contains("cache-control: no-store"));
        assert!(health.contains("\"app\":\"sqlkit\""));

        let bad_host = send_raw(format!(
            "GET /health HTTP/1.1\r\nHost: a1.rebind.test:{port}\r\nConnection: close\r\n\r\n"
        ))
        .await;
        assert!(bad_host.starts_with("HTTP/1.1 403 Forbidden"));

        let missing_host =
            send_raw("GET /health HTTP/1.0\r\nConnection: close\r\n\r\n".to_string()).await;
        assert!(
            missing_host.starts_with("HTTP/1.0 403 Forbidden")
                || missing_host.starts_with("HTTP/1.1 403 Forbidden")
        );

        let no_auth = send_raw(format!(
            "POST /tools HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ))
        .await;
        assert!(no_auth.starts_with("HTTP/1.1 401 Unauthorized"));
        assert!(no_auth.contains("\"status\":401"));

        let origin = send_raw(format!(
            "POST /tools HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://evil.test\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ))
        .await;
        assert!(origin.starts_with("HTTP/1.1 403 Forbidden"));
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 0);

        let ok = send_raw(format!(
            "POST /tools HTTP/1.1\r\nHost: LOCALHOST:{port}\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ))
        .await;
        assert!(ok.starts_with("HTTP/1.1 200 OK"));
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);

        server.abort();
    }
}
