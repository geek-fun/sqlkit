//! Shared Geekfun console API plumbing: base URL resolution and a process
//! wide HTTP client (the console endpoints are low-frequency, so one client
//! is built once and reused).

use std::sync::OnceLock;
use std::time::Duration;

// Console API (data plane) — the console web app lives at
// console.geekfun.club, the API it and the desktop clients talk to is
// served from geekfun-api.wentsen.com (see geekfun iac/serverlessinsight.yml).
const CONSOLE_PROD_URL: &str = "https://geekfun-api.wentsen.com";
const CONSOLE_DEV_URL: &str = "http://localhost:5174";

pub fn api_base_url() -> &'static str {
    #[cfg(target_env = "ohos")]
    if option_env!("SQLKIT_OHOS_IAP_SANDBOX") == Some("1") {
        return "http://127.0.0.1:5174";
    }
    if cfg!(debug_assertions) {
        // Desktop debug uses localhost. A mobile device defaults to the hosted API.
        // SQLKIT_CONSOLE_API_URL repoints them (e.g. at prod) without a
        // rebuild. Release builds always use the production URL.
        static DEV_BASE: OnceLock<Box<str>> = OnceLock::new();
        DEV_BASE
            .get_or_init(|| {
                std::env::var("SQLKIT_CONSOLE_API_URL")
                    .ok()
                    .filter(|raw| !raw.trim().is_empty())
                    .map(Into::into)
                    .unwrap_or_else(|| {
                        if cfg!(mobile) {
                            CONSOLE_PROD_URL.into()
                        } else {
                            CONSOLE_DEV_URL.into()
                        }
                    })
            })
            .as_ref()
    } else {
        CONSOLE_PROD_URL
    }
}

pub fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        let builder = reqwest::Client::builder().timeout(Duration::from_secs(10));
        // A pooled socket outlives its tokio test runtime; never keep idle sockets.
        #[cfg(test)]
        let builder = builder.pool_max_idle_per_host(0);
        builder
            .build()
            .expect("reqwest client with static configuration")
    })
}
