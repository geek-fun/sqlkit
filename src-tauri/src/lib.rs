#[cfg(desktop)]
include!("desktop_app.rs");

#[cfg(any(mobile, test))]
mod mobile;

#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_opener::init())
        .manage(mobile::Requests::default())
        .invoke_handler(tauri::generate_handler![
            mobile::mobile_read,
            mobile::mobile_cancel
        ])
        .run(tauri::generate_context!())
        .expect("Failed to start SqlKit");
}
