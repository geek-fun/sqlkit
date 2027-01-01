use napi_ohos::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::Manager;

static BACK_ENABLED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn set_ohos_back_enabled(enabled: bool) {
    BACK_ENABLED.store(enabled && handheld(), Ordering::Relaxed);
}

fn send_window_event(script: &'static str) -> bool {
    crate::APP_HANDLE
        .get()
        .and_then(|app| app.get_webview_window("main"))
        .is_some_and(|window| window.eval(script).is_ok())
}

#[napi_derive_ohos::napi]
pub fn handle_mobile_back() -> bool {
    BACK_ENABLED.load(Ordering::Relaxed)
        && send_window_event("window.dispatchEvent(new Event('sqlkit-back'))")
}

#[napi_derive_ohos::napi]
pub fn notify_foreground() {
    send_window_event("window.dispatchEvent(new Event('sqlkit-foreground'))");
}

static TITLE_BUTTONS: Mutex<Option<(u32, u32)>> = Mutex::new(None);

type ThemeCallback = ThreadsafeFunction<bool, (), bool, napi_ohos::Status, false>;

#[derive(Default)]
struct TitleTheme {
    dark: Option<bool>,
    callback: Option<ThemeCallback>,
}

impl TitleTheme {
    fn apply(&self) {
        if let (Some(callback), Some(dark)) = (&self.callback, self.dark) {
            callback.call(dark, ThreadsafeFunctionCallMode::NonBlocking);
        }
    }
}

// Vue hydration and the ArkUI window stage can finish in either order.
static TITLE_THEME: std::sync::LazyLock<Mutex<TitleTheme>> =
    std::sync::LazyLock::new(Mutex::default);

#[napi_derive_ohos::napi]
pub fn set_title_theme_callback(callback: Option<ThemeCallback>) {
    if let Ok(mut state) = TITLE_THEME.lock() {
        state.callback = callback;
        state.apply();
    }
}

#[tauri::command]
pub fn set_ohos_window_theme(dark: bool) {
    if let Ok(mut state) = TITLE_THEME.lock() {
        state.dark = Some(dark);
        state.apply();
    }
}

pub fn title_bar_script() -> Option<String> {
    let (width, height) = (*TITLE_BUTTONS.lock().ok()?)?;
    Some(format!(
        "document.documentElement.style.setProperty('--ohos-controls-width', '{width}px');\
         document.documentElement.style.setProperty('--ohos-controls-height', '{height}px');"
    ))
}

#[napi_derive_ohos::napi]
pub fn set_title_button_area(width: u32, height: u32) {
    if let Ok(mut area) = TITLE_BUTTONS.lock() {
        if *area == Some((width, height)) {
            return;
        }
        *area = Some((width, height));
    }
    if let Some(window) = crate::APP_HANDLE
        .get()
        .and_then(|app| app.get_webview_window("main"))
    {
        if let Some(script) = title_bar_script() {
            let _ = window.eval(script);
        }
    }
}

type LinkCallback = ThreadsafeFunction<
    String,
    napi_ohos::bindgen_prelude::Promise<bool>,
    String,
    napi_ohos::Status,
    false,
>;
static EXTERNAL_LINK: Mutex<Option<std::sync::Arc<LinkCallback>>> = Mutex::new(None);

#[napi_derive_ohos::napi]
pub fn set_external_link_callback(callback: Option<LinkCallback>) {
    if let Ok(mut link) = EXTERNAL_LINK.lock() {
        *link = callback.map(std::sync::Arc::new);
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkTarget {
    Account,
    Repository,
    Website,
}

// Keep the IPC surface limited to the same destinations as the desktop UI.
#[tauri::command]
pub async fn open_ohos_link(target: LinkTarget) -> Result<(), String> {
    if matches!(target, LinkTarget::Account) && ohos_handheld().await? {
        return Err("unavailable".into());
    }
    let url = match target {
        LinkTarget::Account => "https://console.geekfun.club/home/settings",
        LinkTarget::Website => "https://www.geekfun.club",
        LinkTarget::Repository => "https://github.com/geek-fun/sqlkit",
    };
    open_external_link(url.to_owned()).await
}

pub async fn open_external_link(url: String) -> Result<(), String> {
    let callback = EXTERNAL_LINK
        .lock()
        .ok()
        .and_then(|link| link.clone())
        .ok_or("Window unavailable")?;
    let open = async {
        let result = callback.call_async(url).await.map_err(|e| e.to_string())?;
        result.await.map_err(|e| e.to_string())
    };
    match tokio::time::timeout(std::time::Duration::from_secs(10), open).await {
        Ok(Ok(true)) => Ok(()),
        _ => Err("Unable to open browser".into()),
    }
}

type SessionCallback = ThreadsafeFunction<
    String,
    napi_ohos::bindgen_prelude::Promise<String>,
    String,
    napi_ohos::Status,
    false,
>;
static SESSION_ASSET: Mutex<Option<std::sync::Arc<SessionCallback>>> = Mutex::new(None);

#[napi_derive_ohos::napi]
pub fn set_session_callback(callback: Option<SessionCallback>) {
    if let Ok(mut slot) = SESSION_ASSET.lock() {
        *slot = callback.map(std::sync::Arc::new);
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedSession {
    refresh_token: String,
    user_id: String,
    username: String,
    email: String,
}

#[derive(serde::Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum SessionAction {
    Read,
    Clear,
    Save { record: SavedSession },
}

#[tauri::command]
pub async fn ohos_session(request: SessionAction) -> Result<Option<SavedSession>, String> {
    if ohos_handheld().await? {
        return Err("unavailable".into());
    }
    let operation = match request {
        SessionAction::Read => "read".to_owned(),
        SessionAction::Clear => "clear".to_owned(),
        SessionAction::Save { record } => {
            serde_json::to_string(&record).map_err(|_| "account_storage")?
        }
    };
    let task = async {
        // The ability registers the bridge during window creation.
        loop {
            let bridge = SESSION_ASSET.lock().ok().and_then(|slot| slot.clone());
            if let Some(callback) = bridge {
                let result = callback
                    .call_async(operation)
                    .await
                    .map_err(|_| "account_storage")?;
                let value = result.await.map_err(|_| "account_storage")?;
                if value.is_empty() {
                    return Ok(None);
                }
                return serde_json::from_str(&value)
                    .map(Some)
                    .map_err(|_| "account_storage".to_string());
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    };
    tokio::time::timeout(std::time::Duration::from_secs(5), task)
        .await
        .map_err(|_| "account_storage")?
}

pub async fn pc_lease(owner: &str) -> Result<String, String> {
    match ohos_session(SessionAction::Read).await? {
        Some(record) if record.user_id == owner && !record.refresh_token.is_empty() => {
            Ok(record.refresh_token)
        }
        _ => Err("blocked".into()),
    }
}

static HANDHELD: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
static SERVICE: Mutex<Option<std::sync::Arc<SessionCallback>>> = Mutex::new(None);

#[napi_derive_ohos::napi]
pub fn set_service_callback(is_handheld: bool, callback: Option<SessionCallback>) {
    if let Ok(mut slot) = SERVICE.lock() {
        *slot = callback.map(std::sync::Arc::new);
        let _ = HANDHELD.set(is_handheld);
    }
}

pub fn handheld() -> bool {
    HANDHELD.get().copied().unwrap_or(false)
}

#[tauri::command]
pub async fn ohos_handheld() -> Result<bool, String> {
    for _ in 0..100 {
        if let Some(value) = HANDHELD.get() {
            return Ok(*value);
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    Err("account_storage".into())
}

pub async fn service(request: serde_json::Value) -> Result<serde_json::Value, String> {
    let callback = SERVICE
        .lock()
        .ok()
        .and_then(|slot| slot.clone())
        .ok_or("account_storage")?;
    let task = async {
        let promise = callback
            .call_async(request.to_string())
            .await
            .map_err(|_| "account_storage")?;
        let response = promise.await.map_err(|_| "account_storage")?;
        serde_json::from_str(&response).map_err(|_| "invalid_response".to_string())
    };
    let seconds = match request["action"].as_str() {
        Some("buy" | "manage" | "export" | "import") => 540,
        Some("products" | "purchases") => 60,
        _ => 10,
    };
    tokio::time::timeout(std::time::Duration::from_secs(seconds), task)
        .await
        .map_err(|_| "network")?
}

#[tauri::command]
pub async fn workspace_file(data: Option<String>) -> Result<Option<String>, String> {
    use serde_json::json;
    if data
        .as_ref()
        .is_some_and(|text| text.len() > 128 * 1024 * 1024 || !text.starts_with("{\"payload\":"))
    {
        return Err("invalid".into());
    }
    let result = service(match data {
        Some(text) => json!({"action":"export","value":text}),
        None => json!({"action":"import"}),
    })
    .await?;
    if result["error"].is_string() {
        return Err("storage".into());
    }
    Ok(result["value"].as_str().map(str::to_owned))
}
