pub fn main() {
    tauri_build::build();

    // The OHOS runtime also sets cfg(mobile), but only iOS and Android
    // implement the native account plugin.
    println!("cargo:rustc-check-cfg=cfg(mobile_account)");
    if matches!(
        std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
        Ok("ios" | "android")
    ) {
        println!("cargo:rustc-cfg=mobile_account");
    }

    let content = include_str!("../package.json");
    let version = content
        .lines()
        .find_map(|line| {
            let trimmed = line.trim();
            if trimmed.starts_with("\"version\"") {
                trimmed
                    .split(':')
                    .nth(1)?
                    .trim()
                    .trim_matches(|c| c == ',' || c == '"' || c == ' ')
                    .to_string()
                    .into()
            } else {
                None
            }
        })
        .expect("version field not found in package.json");
    println!("cargo:rustc-env=APP_VERSION={}", version);

    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("ohos") {
        println!("cargo:rerun-if-changed=icons/tray-template.png");
        println!("cargo:rerun-if-changed=icons/tray.png");
    }
}
