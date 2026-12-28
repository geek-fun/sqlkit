use serde::Deserialize;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LegalDocument {
    Privacy,
    Terms,
}

impl LegalDocument {
    fn url(self, locale: &str) -> String {
        let language = match locale.split(['-', '_']).next() {
            Some(tag) if tag.eq_ignore_ascii_case("zh") => "zh",
            _ => "en",
        };
        let document = match self {
            Self::Privacy => "privacy",
            Self::Terms => "terms",
        };
        format!("https://console.geekfun.club/legal/sqlkit/{language}/{document}")
    }
}

#[tauri::command]
pub async fn open_legal_document(
    app: tauri::AppHandle,
    document: LegalDocument,
    locale: String,
) -> Result<(), String> {
    let url = document.url(&locale);
    #[cfg(target_env = "ohos")]
    {
        let _ = app;
        crate::ohos_window::open_external_link(url).await
    }
    #[cfg(mobile_account)]
    {
        tauri_plugin_mobile_account::native(&app, "legal", serde_json::json!({ "url": url }))
            .await
            .map(|_| ())
    }
    #[cfg(desktop)]
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::LegalDocument;

    #[test]
    fn legal_urls_only_use_supported_languages_and_documents() {
        for (locale, language) in [
            ("zh-CN", "zh"),
            ("zh-TW", "zh"),
            ("zh-Hant-HK", "zh"),
            ("ZH", "zh"),
            ("en-US", "en"),
            ("es-ES", "en"),
            ("ja-JP", "en"),
            ("ko-KR", "en"),
            ("pt-BR", "en"),
            ("zh/../evil", "en"),
            ("", "en"),
        ] {
            for name in ["terms", "privacy"] {
                let doc: LegalDocument = serde_json::from_value(serde_json::json!(name)).unwrap();
                assert_eq!(
                    doc.url(locale),
                    format!("https://console.geekfun.club/legal/sqlkit/{language}/{name}")
                );
            }
        }
        for invalid in ["refund", "https://example.com", "../privacy"] {
            assert!(serde_json::from_value::<LegalDocument>(serde_json::json!(invalid)).is_err());
        }
    }
}
