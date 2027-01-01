// Keep receipts, developer payloads and store callbacks out of the webview.
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Products,
    Buy { sku: String },
    Restore,
    Resume,
    Manage,
}

trait Port {
    async fn store(&self, request: Value) -> Result<Value, String>;
    async fn api(&self, action: &str, body: Value) -> Result<Value, String>;
}

fn receipt(raw: &str) -> Result<Value, String> {
    let item = serde_json::from_str::<Value>(raw).unwrap_or(Value::Null);
    if let (Some(token), Some(order)) = (
        item["purchaseToken"].as_str(),
        item["purchaseOrderId"].as_str(),
    ) {
        if !token.is_empty() && !order.is_empty() {
            return Ok(json!({"proof":token,"purchaseOrderId":order}));
        }
    }
    let signed = item["jwsSubscriptionStatus"]
        .as_str()
        .or_else(|| item["jwsSubGroupStatus"].as_str())
        .unwrap_or(raw);
    if signed.len() <= 64000
        && signed.split('.').count() == 3
        && signed.split('.').all(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        })
    {
        return Ok(json!({"proof":signed}));
    }
    Err("invalid_response".into())
}

fn displayed_fen(price: &str) -> Option<u64> {
    let text: String = price.chars().filter(|c| !c.is_whitespace()).collect();
    let amount = ["CN¥", "CNY", "¥", "￥"]
        .iter()
        .find_map(|unit| text.strip_prefix(unit).or_else(|| text.strip_suffix(unit)))
        .unwrap_or(&text);
    let (yuan, fraction) = amount.split_once(['.', ',']).unwrap_or((amount, ""));
    if yuan.is_empty() || !yuan.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let fen = match fraction.as_bytes() {
        [] => 0,
        [t] if t.is_ascii_digit() => (t - b'0') * 10,
        [t, u] if t.is_ascii_digit() && u.is_ascii_digit() => (t - b'0') * 10 + (u - b'0'),
        _ => return None,
    };
    yuan.parse::<u64>()
        .ok()?
        .checked_mul(100)?
        .checked_add(fen.into())
}

fn match_offer(offer: &Value, product: &Value) -> Option<Value> {
    let sku = offer["sku"].as_str()?;
    let (period, price) = match offer["plan"].as_str()? {
        "MONTHLY" => ("month", 1990),
        "YEARLY" => ("year", 19900),
        _ => return None,
    };
    if sku.is_empty()
        || sku != product["id"]
        || offer["currency"] != "CNY"
        || product["currency"] != "CNY"
        || offer["priceMinor"] != price
        || product["microPrice"] != price * 10000
        || product["period"] != period
        || displayed_fen(product["price"].as_str()?)? != price
    {
        return None;
    }
    Some(json!({"sku":sku,"period":period,"price":product["price"]}))
}

fn is_store_failure(code: &str) -> bool {
    matches!(
        code,
        "storeSignIn"
            | "storeAuthorization"
            | "storeProduct"
            | "storeRegion"
            | "storeUnsupported"
            | "storeNetwork"
            | "storeBusy"
            | "storeUnavailable"
    )
}

fn store_reply(reply: Value) -> Result<Value, String> {
    match reply["error"].as_str() {
        None => Ok(reply),
        Some(code) if is_store_failure(code) => Err(code.into()),
        Some(_) => Err("storeUnavailable".into()),
    }
}

async fn products(
    port: &impl Port,
    prepared: &Value,
    checkout: bool,
) -> Result<Vec<Value>, String> {
    let offers = prepared["products"].as_array().ok_or("invalid_response")?;
    if offers.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<_> = offers.iter().map(|o| &o["sku"]).collect();
    let reply = port
        .store(json!({"action":"products","ids":ids,"checkout":checkout}))
        .await?;
    let available = reply["products"]
        .as_array()
        .filter(|items| !items.is_empty())
        .ok_or("storeUnavailable")?;
    let matched: Vec<_> = offers
        .iter()
        .filter_map(|o| available.iter().find_map(|p| match_offer(o, p)))
        .collect();
    if matched.is_empty() {
        return Err("price".into());
    }
    Ok(matched)
}

async fn browse(port: &impl Port) -> Result<Value, String> {
    let prepared = prepare(port, json!({"region":"CN"})).await?;
    match products(port, &prepared, false).await {
        Ok(items) => Ok(json!({"products":items})),
        Err(reason) if is_store_failure(&reason) || reason == "price" => {
            // The service can describe eligible terms, but only the store can quote a price.
            let terms: Vec<_> = prepared["products"]
                .as_array()
                .ok_or("invalid_response")?
                .iter()
                .filter_map(|item| match item["plan"].as_str()? {
                    "MONTHLY" => Some("month"),
                    "YEARLY" => Some("year"),
                    _ => None,
                })
                .collect();
            Ok(json!({"products":[], "terms":terms, "unavailable":reason}))
        }
        Err(reason) => Err(reason),
    }
}

async fn reconcile(port: &impl Port, proof: Value) -> Result<bool, String> {
    let result = port.api("restore", proof).await?;
    match result["state"].as_str() {
        Some("active" | "canceled") => Ok(true),
        Some("expired" | "revoked" | "replaced") => Ok(false),
        _ => Err("pending".into()),
    }
}

async fn recover(port: &impl Port, explicit: bool) -> Result<Value, String> {
    let mut seen = HashSet::new();
    let mut active = false;
    let mut failure = None;
    for current in [false, true] {
        if current && !explicit {
            break;
        }
        let mut cursor = String::new();
        let mut visited = HashSet::new();
        loop {
            if !visited.insert(cursor.clone()) || visited.len() > 100 {
                return Err("invalid_response".into());
            }
            let page = port
                .store(json!({"action":"purchases","current":current,"cursor":cursor}))
                .await?;
            for record in page["records"].as_array().ok_or("invalid_response")? {
                let raw = record.as_str().ok_or("invalid_response")?;
                if !seen.insert(raw.to_string()) {
                    continue;
                }
                match receipt(raw) {
                    Ok(proof) => match reconcile(port, proof).await {
                        Ok(valid) => active |= valid,
                        Err(e) if e.contains("SESSION_REJECTED") => return Err(e),
                        Err(e) => failure = Some(e),
                    },
                    Err(e) => failure = Some(e),
                }
            }
            cursor = page["cursor"].as_str().unwrap_or_default().to_owned();
            if cursor.is_empty() {
                break;
            }
        }
    }
    if !active {
        if let Some(e) = failure {
            return Err(e);
        }
    }
    Ok(json!({"state":if active {"verified"} else if seen.is_empty() {"empty"} else {"inactive"}}))
}

async fn prepare(port: &impl Port, body: Value) -> Result<Value, String> {
    match port.api("prepare", body.clone()).await {
        Err(e) if e == "network" => port.api("prepare", body).await,
        other => other,
    }
}

async fn run(port: &impl Port, request: Request) -> Result<Value, String> {
    match request {
        Request::Resume => recover(port, false).await,
        Request::Restore => recover(port, true).await,
        Request::Manage => {
            port.store(json!({"action":"manage"})).await?;
            Ok(json!({"state":"managed"}))
        }
        Request::Products => browse(port).await,
        Request::Buy { sku } => {
            if sku.is_empty() || sku.len() > 200 {
                return Err("invalid".into());
            }
            let id = uuid::Uuid::new_v4().to_string();
            let selection = |action: &str| json!({"region":"CN","checkout":{"action":action,"requestId":id,"sku":sku}});
            // A lost reply may have reserved the checkout already. Never retry the cashier.
            let prepared = prepare(port, selection("reserve")).await?;
            let token = prepared["accountToken"]
                .as_str()
                .filter(|t| !t.is_empty())
                .ok_or("blocked")?;
            let checked = products(port, &prepared, true).await;
            if !checked
                .as_ref()
                .is_ok_and(|items| items.iter().any(|p| p["sku"] == sku))
            {
                prepare(port, selection("cancel")).await?;
                return Err(checked.err().unwrap_or_else(|| "price".into()));
            }
            let outcome = port
                .store(json!({"action":"buy","id":sku,"payload":token}))
                .await;
            if outcome.as_ref().is_ok_and(|v| v["cancelled"] == true) {
                prepare(port, selection("cancel")).await?;
                return Ok(json!({"state":"cancelled"}));
            }
            if outcome.as_ref().is_ok_and(|v| v["rejected"] == true) {
                prepare(port, selection("cancel")).await?;
                return Err("blocked".into());
            }
            // A timeout or missing receipt is not proof of cancellation.
            if let Err(e) = prepare(port, selection("pending")).await {
                if e.contains("SESSION_REJECTED") {
                    return Err(e);
                }
            }
            let response = outcome.map_err(|e| {
                if e.contains("SESSION_REJECTED") {
                    e
                } else {
                    "pending".into()
                }
            })?;
            let data =
                receipt(response["record"].as_str().ok_or("pending")?).map_err(|_| "pending")?;
            let valid = reconcile(port, data).await?;
            Ok(json!({"state":if valid {"verified"}else{"inactive"}}))
        }
    }
}

#[cfg(target_env = "ohos")]
mod native {
    use super::*;
    use crate::{mobile_account, ohos_window, session};
    use tauri::{AppHandle, Manager};
    use tokio::sync::OnceCell;

    enum Native {
        Handheld(String),
        Computer {
            app: AppHandle,
            lease: String,
            owner: String,
            access: OnceCell<String>,
        },
    }

    impl Native {
        async fn access(&self) -> Result<String, String> {
            match self {
                Self::Handheld(handle) => mobile_account::access(handle).await,
                Self::Computer {
                    app, lease, access, ..
                } => {
                    // Activation after replacement can leave a pre-activation JWT in the UI.
                    // Rotate the device-bound lease once, only when this operation needs the API.
                    let token = access
                        .get_or_try_init(|| async {
                            session::rotate_session_now(
                                Some(lease.clone()),
                                app.state(),
                                app.state(),
                                app.clone(),
                            )
                            .await
                            .map(|session| session.access_token)
                            .map_err(|error| {
                                if error.contains(session::SESSION_REJECTED_ERROR_TYPE) {
                                    error
                                } else {
                                    "sessionUnavailable".to_owned()
                                }
                            })
                        })
                        .await?;
                    Ok(token.clone())
                }
            }
        }

        async fn check_owner(&self) -> Result<(), String> {
            match self {
                Self::Handheld(handle) => mobile_account::access(handle).await.map(|_| ()),
                Self::Computer { owner, .. } => ohos_window::pc_lease(owner).await.map(|_| ()),
            }
        }
    }

    impl Port for Native {
        async fn store(&self, request: Value) -> Result<Value, String> {
            self.check_owner().await?;
            let result = ohos_window::service(request).await.map_err(|e| {
                if e == "network" {
                    "storeNetwork".to_owned()
                } else {
                    e
                }
            })?;
            self.check_owner().await?;
            store_reply(result)
        }

        async fn api(&self, action: &str, body: Value) -> Result<Value, String> {
            let url = format!("/api/v1/billing/huawei/sqlkit/{action}");
            let token = self.access().await?;
            let result = mobile_account::post(&url, body.clone(), Some(&token)).await;
            if let Self::Handheld(handle) = self {
                if result
                    .as_ref()
                    .is_err_and(|e| e.contains(session::SESSION_REJECTED_ERROR_TYPE))
                {
                    mobile_account::rotate(handle).await?;
                    let token = self.access().await?;
                    return mobile_account::post(&url, body, Some(&token)).await;
                }
            }
            result
        }
    }

    pub async fn execute(
        app: AppHandle,
        handle: Option<String>,
        owner: Option<String>,
        request: Request,
    ) -> Result<Value, String> {
        static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _lock = BUSY.try_lock().map_err(|_| "busy")?;
        let port = if ohos_window::ohos_handheld().await? {
            Native::Handheld(handle.ok_or("blocked")?)
        } else {
            let owner = owner.filter(|id| !id.is_empty()).ok_or("blocked")?;
            let lease = ohos_window::pc_lease(&owner).await?;
            Native::Computer {
                app,
                lease,
                owner,
                access: OnceCell::new(),
            }
        };
        run(&port, request).await
    }
}

#[cfg(target_env = "ohos")]
#[tauri::command]
pub async fn huawei_billing(
    app: tauri::AppHandle,
    handle: Option<String>,
    owner: Option<String>,
    request: Request,
) -> Result<Value, String> {
    native::execute(app, handle, owner, request).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct Mock {
        calls: RefCell<Vec<Value>>,
        replies: RefCell<std::collections::VecDeque<Result<Value, String>>>,
    }
    impl Mock {
        fn new(replies: Vec<Value>) -> Self {
            Self {
                calls: RefCell::default(),
                replies: RefCell::new(
                    replies
                        .into_iter()
                        .map(|v| {
                            if v.is_null() {
                                Err("network".into())
                            } else {
                                Ok(v)
                            }
                        })
                        .collect(),
                ),
            }
        }
        fn step(&self, action: &str, input: Value) -> Result<Value, String> {
            self.calls.borrow_mut().push(json!([action, input]));
            self.replies
                .borrow_mut()
                .pop_front()
                .expect("Unexpected request")
        }
    }
    impl Port for Mock {
        async fn store(&self, input: Value) -> Result<Value, String> {
            store_reply(self.step("store", input)?)
        }
        async fn api(&self, action: &str, input: Value) -> Result<Value, String> {
            self.step(action, input)
        }
    }
    fn prepared() -> Value {
        json!({"accountToken":"opaque","products":[{"sku":"m","plan":"MONTHLY","priceMinor":1990,"currency":"CNY"}]})
    }
    fn catalog() -> Value {
        json!({"products":[{"id":"m","period":"month","price":"¥19.90","microPrice":19900000,"currency":"CNY"}]})
    }
    fn buy() -> Request {
        Request::Buy { sku: "m".into() }
    }
    #[test]
    fn accepts_only_order_locators_or_signed_status_for_server_lookup() {
        assert_eq!(
            receipt(r#"{"purchaseToken":"t","purchaseOrderId":"o","extra":"ignored"}"#).unwrap(),
            json!({"proof":"t","purchaseOrderId":"o"})
        );
        for raw in [
            r#"{"jwsSubscriptionStatus":"a.b.c"}"#,
            r#"{"jwsSubGroupStatus":"a.b.c"}"#,
            "a.b.c",
        ] {
            assert_eq!(receipt(raw).unwrap(), json!({"proof":"a.b.c"}));
        }
        for raw in ["", "bad", "a.b.", r#"{"purchaseToken":"t"}"#] {
            assert!(receipt(raw).is_err());
        }
    }
    #[test]
    fn compares_price_in_fen_period_sku_and_currency() {
        let offer = prepared()["products"][0].clone();
        let product = catalog()["products"][0].clone();
        assert_eq!(match_offer(&offer, &product).unwrap()["price"], "¥19.90");
        for (k, v) in [
            ("period", json!("year")),
            ("currency", json!("USD")),
            ("microPrice", json!(1990)),
            ("id", json!("other")),
            ("price", json!("")),
            ("price", json!("¥199.00")),
            ("price", json!("$19.90")),
        ] {
            let mut p = product.clone();
            p[k] = v;
            assert!(match_offer(&offer, &p).is_none());
        }
        assert!(match_offer(&json!({"sku":"y","plan":"YEARLY","priceMinor":19900,"currency":"CNY"}),&json!({"id":"y","period":"year","microPrice":199000000,"price":"¥199","currency":"CNY"})).is_some());
    }
    #[test]
    fn accepts_local_currency_formats_without_rounding() {
        for amount in ["￥19.90", "CN¥ 19,90", "19.9 CNY", "19.90"] {
            assert_eq!(displayed_fen(amount), Some(1990));
        }
        for amount in ["19.901", "9999999999999999999", "19.90 / 99", "-19.90"] {
            assert_eq!(displayed_fen(amount), None);
        }
    }

    #[tokio::test]
    async fn reservation_retry_reuses_the_request_and_only_buys_once() {
        let p = Mock::new(vec![
            Value::Null,
            prepared(),
            catalog(),
            json!({"cancelled":true}),
            json!({}),
        ]);
        assert_eq!(run(&p, buy()).await.unwrap()["state"], "cancelled");
        let calls = p.calls.borrow();
        assert_eq!(calls[0], calls[1]);
        assert_eq!(
            calls[1][1]["checkout"]["requestId"],
            calls[4][1]["checkout"]["requestId"]
        );
        assert_eq!(
            calls
                .iter()
                .filter(|call| call[0] == "store" && call[1]["action"] == "buy")
                .count(),
            1
        );
    }

    #[tokio::test]
    async fn blocked_accounts_never_open_the_cashier() {
        let p = Mock::new(vec![json!({"products":[],"accountToken":null})]);
        assert_eq!(run(&p, buy()).await.unwrap_err(), "blocked");
        assert_eq!(p.calls.borrow().len(), 1);
        let p = Mock::new(vec![json!({"products":[]})]);
        assert_eq!(
            run(&p, Request::Products).await.unwrap()["products"],
            json!([])
        );
    }
    #[tokio::test]
    async fn products_are_redacted_and_manage_is_native() {
        let p = Mock::new(vec![prepared(), catalog(), json!({})]);
        let view = run(&p, Request::Products).await.unwrap();
        assert_eq!(
            view,
            json!({"products":[{"sku":"m","period":"month","price":"¥19.90"}]})
        );
        run(&p, Request::Manage).await.unwrap();
        assert_eq!(p.calls.borrow()[2][1]["action"], "manage");
    }
    #[tokio::test]
    async fn retries_the_catalog_request_without_reserving_or_opening_the_cashier() {
        let p = Mock::new(vec![Value::Null, prepared(), catalog()]);
        let view = run(&p, Request::Products).await.unwrap();
        assert_eq!(view["products"][0]["price"], "¥19.90");
        let calls = p.calls.borrow();
        assert_eq!(calls[0], json!(["prepare", {"region":"CN"}]));
        assert_eq!(calls[0], calls[1]);
        assert_eq!(
            calls[2],
            json!(["store", {"action":"products","ids":["m"],"checkout":false}])
        );
        let p = Mock::new(vec![Value::Null, Value::Null]);
        assert_eq!(run(&p, Request::Products).await.unwrap_err(), "network");
    }
    #[tokio::test]
    async fn unavailable_store_exposes_eligible_terms_without_prices_skus_or_secrets() {
        let server = json!({"accountToken":"opaque","products":[
            {"plan":"MONTHLY","sku":"m"},{"plan":"YEARLY","sku":"y"},{"plan":"unrecognized"}
        ]});
        for (input, expected) in [
            (json!({"error":"storeSignIn"}), "storeSignIn"),
            (json!({"error":"storeAuthorization"}), "storeAuthorization"),
            (json!({"error":"storeProduct"}), "storeProduct"),
            (json!({"error":"storeUnsupported"}), "storeUnsupported"),
            (json!({"error":"storeRegion"}), "storeRegion"),
            (json!({"error":"storeBusy"}), "storeBusy"),
            (json!({"error":"storeNetwork"}), "storeNetwork"),
            (json!({"error":"opaque store data"}), "storeUnavailable"),
            (json!({"products":[]}), "storeUnavailable"),
            (catalog(), "price"),
        ] {
            let p = Mock::new(vec![server.clone(), input]);
            assert_eq!(
                run(&p, Request::Products).await.unwrap(),
                json!({"products":[],"terms":["month","year"],"unavailable":expected})
            );
        }
        let p = Mock::new(vec![server, Value::Null]);
        p.replies.borrow_mut()[1] = Err("SESSION_REJECTED".into());
        assert_eq!(
            run(&p, Request::Products).await.unwrap_err(),
            "SESSION_REJECTED"
        );
    }
    #[tokio::test]
    async fn failed_environment_check_releases_reservation_without_a_purchase() {
        let p = Mock::new(vec![
            prepared(),
            json!({"error":"storeUnsupported"}),
            json!({}),
        ]);
        assert_eq!(run(&p, buy()).await.unwrap_err(), "storeUnsupported");
        let calls = p.calls.borrow();
        assert_eq!(calls[1][1]["checkout"], true);
        assert_eq!(calls[2][1]["checkout"]["action"], "cancel");
        assert_eq!(calls.len(), 3);
    }
    #[tokio::test]
    async fn reservation_is_rechecked_before_the_cashier() {
        let mut changed = catalog();
        changed["products"][0]["microPrice"] = json!(100);
        let p = Mock::new(vec![prepared(), changed, json!({})]);
        assert_eq!(run(&p, buy()).await.unwrap_err(), "price");
        assert_eq!(p.calls.borrow()[2][1]["checkout"]["action"], "cancel");
    }
    #[tokio::test]
    async fn only_definitive_cancellation_releases_a_checkout() {
        for (reply, action) in [
            (json!({"cancelled":true}), "cancel"),
            (Value::Null, "pending"),
            (json!({}), "pending"),
        ] {
            let p = Mock::new(vec![prepared(), catalog(), reply, json!({})]);
            let result = run(&p, buy()).await;
            assert_eq!(result.is_ok(), action == "cancel");
            let calls = p.calls.borrow();
            assert_eq!(calls[0][1]["checkout"]["action"], "reserve");
            assert_eq!(calls[2][1]["payload"], "opaque");
            assert_eq!(calls[3][1]["checkout"]["action"], action);
            assert_eq!(
                calls[0][1]["checkout"]["requestId"],
                calls[3][1]["checkout"]["requestId"]
            );
        }
    }
    #[tokio::test]
    async fn retries_definitive_rejection_without_reopening_the_cashier() {
        let p = Mock::new(vec![
            prepared(),
            catalog(),
            json!({"rejected":true}),
            Value::Null,
            json!({}),
        ]);
        assert_eq!(run(&p, buy()).await.unwrap_err(), "blocked");
        let calls = p.calls.borrow();
        assert_eq!(calls[3], calls[4]);
        assert_eq!(calls[4][1]["checkout"]["action"], "cancel");
    }
    #[tokio::test]
    async fn verified_restore_survives_unrelated_orders_but_not_session_loss() {
        for reason in ["5102", "SESSION_REJECTED"] {
            let p = Mock::new(vec![
                json!({"records":["a.b.c","d.e.f"]}),
                json!({"state":"active"}),
                Value::Null,
                json!({"records":[]}),
            ]);
            p.replies.borrow_mut()[2] = Err(reason.into());
            let result = run(&p, Request::Restore).await;
            if reason == "5102" {
                assert_eq!(result.unwrap()["state"], "verified");
            } else {
                assert_eq!(result.unwrap_err(), reason);
                assert_eq!(p.calls.borrow().len(), 3);
            }
        }
    }
    #[tokio::test]
    async fn only_verified_entitlements_report_success() {
        for (state, expected) in [
            ("active", "verified"),
            ("canceled", "verified"),
            ("revoked", "inactive"),
            ("expired", "inactive"),
            ("retry", "pending"),
            ("pending", "pending"),
        ] {
            let p = Mock::new(vec![
                prepared(),
                catalog(),
                json!({"record":"a.b.c"}),
                json!({}),
                json!({"state":state,"finish":false}),
            ]);
            let result = run(&p, buy()).await;
            if expected == "pending" {
                assert_eq!(result.unwrap_err(), "pending");
            } else {
                assert_eq!(result.unwrap()["state"], expected);
            }
            assert_eq!(p.calls.borrow()[4], json!(["restore",{"proof":"a.b.c"}]));
        }
    }
    #[tokio::test]
    async fn restore_follows_pages_and_deduplicates_unfinished_and_current_orders() {
        let p = Mock::new(vec![
            json!({"records":["a.b.c"],"cursor":"next"}),
            json!({"state":"expired"}),
            json!({"records":[]}),
            json!({"records":["a.b.c","a.b.d"]}),
            json!({"state":"active"}),
        ]);
        assert_eq!(
            run(&p, Request::Restore).await.unwrap()["state"],
            "verified"
        );
        let calls = p.calls.borrow();
        assert_eq!(calls[2][1]["cursor"], "next");
        assert_eq!(calls[3][1]["current"], true);
        assert_eq!(calls.len(), 5);
    }
    #[tokio::test]
    async fn resume_only_reads_unfinished_and_stops_on_stale_page_tokens() {
        let p = Mock::new(vec![json!({"records":[]})]);
        assert_eq!(run(&p, Request::Resume).await.unwrap()["state"], "empty");
        let p = Mock::new(vec![
            json!({"records":[],"cursor":"x"}),
            json!({"records":[],"cursor":"x"}),
        ]);
        assert_eq!(
            run(&p, Request::Resume).await.unwrap_err(),
            "invalid_response"
        );
    }
}
