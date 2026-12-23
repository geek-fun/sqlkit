use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Clone)]
pub(super) struct Pending {
    id: String,
    pub(super) secret: String,
    issued: std::time::Instant,
    pub(super) kind: &'static str,
    pub(super) email: String,
}
static PENDING: Mutex<Option<Pending>> = Mutex::const_new(None);

pub(super) async fn park(kind: &'static str, secret: String, email: String) -> String {
    let id = Uuid::new_v4().to_string();
    *PENDING.lock().await = Some(Pending {
        id: id.clone(),
        secret,
        issued: std::time::Instant::now(),
        kind,
        email,
    });
    id
}
pub(super) async fn lookup(id: &str, kinds: &[&str]) -> Result<Pending, String> {
    PENDING
        .lock()
        .await
        .as_ref()
        .filter(|item| {
            item.id == id
                && kinds.contains(&item.kind)
                && item.issued.elapsed().as_secs() < if item.kind == "replace" { 300 } else { 180 }
        })
        .cloned()
        .ok_or_else(|| "5043".into())
}

pub(super) async fn clear() {
    *PENDING.lock().await = None;
}

pub(super) async fn complete(id: &str, error: Option<&str>) {
    if matches!(
        error,
        Some("network" | "429" | "invalid_response" | "account_storage")
    ) {
        return;
    }
    let mut entry = PENDING.lock().await;
    if entry.as_ref().is_some_and(|item| item.id == id) {
        *entry = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn retry_only_the_matching_live_challenge() {
        let id = park("apple", "sample".into(), String::new()).await;
        assert!(lookup(&id, &["replace"]).await.is_err());
        assert!(lookup("other", &["apple"]).await.is_err());
        for error in ["network", "429", "invalid_response", "account_storage"] {
            complete(&id, Some(error)).await;
            assert_eq!(lookup(&id, &["apple"]).await.unwrap().secret, "sample");
        }
        let next = park("replace", "next".into(), "a@example.org".into()).await;
        complete(&id, None).await;
        let item = lookup(&next, &["replace"]).await.unwrap();
        assert_eq!(item.email, "a@example.org");
        complete(&next, Some("5043")).await;
        assert!(lookup(&next, &["replace"]).await.is_err());
        let id = park("google", "sample".into(), String::new()).await;
        complete(&id, None).await;
        assert!(lookup(&id, &["google"]).await.is_err());
        let id = park("apple", "sample".into(), String::new()).await;
        PENDING.lock().await.as_mut().unwrap().issued -= std::time::Duration::from_secs(181);
        assert!(lookup(&id, &["apple"]).await.is_err());
        clear().await;
    }
}
