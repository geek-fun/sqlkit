//! HarmonyOS PC uses the in-app email form and a desktop device lease.
use crate::device_activation::DeviceLimitInfo;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Login {
        email: String,
        password: String,
        verification: String,
    },
    LoginCode {
        email: String,
        code: String,
        verification: String,
    },
    Register {
        email: String,
        password: String,
        code: String,
        verification: String,
        consent: bool,
    },
    Code {
        email: String,
        register: bool,
    },
    Reset {
        email: String,
    },
}

fn build_request(
    request: Request,
    device: impl FnOnce() -> Value,
) -> Result<(&'static str, Value), String> {
    let (route, verification, mut body) = match request {
        Request::Code { email, register } => {
            return Ok((
                "/api/accounts/mailer",
                json!({
                    "email": email, "email_type": if register { "REGISTER" } else { "LOGIN" }
                }),
            ))
        }
        Request::Reset { email } => {
            return Ok(("/api/auth/forgot-password", json!({"email":email})))
        }
        Request::Login {
            email,
            password,
            verification,
        } => (
            "/api/auth/login",
            verification,
            json!({"mode":"password","email":email,"password":password}),
        ),
        Request::LoginCode {
            email,
            code,
            verification,
        } => (
            "/api/auth/login",
            verification,
            json!({"mode":"code","email":email,"code":code}),
        ),
        Request::Register {
            email,
            password,
            code,
            verification,
            consent,
        } => {
            if !consent {
                return Err("consent".into());
            }
            (
                "/api/auth/register",
                verification,
                json!({
                    "mode":"password","email":email,"code":code,"password":password,
                    "product":"sqlkit","consent":true
                }),
            )
        }
    };
    if verification.trim().is_empty() || verification.len() > 2048 {
        return Err("4291".into());
    }
    body["turnstile_token"] = json!(verification);
    body["device"] = device();
    Ok((route, body))
}

fn response(status: u16, envelope: Value, login: bool) -> Result<Value, String> {
    let code = envelope["code"].as_u64().unwrap_or(status as u64);
    let limited = login && status == 400 && code == 5030;
    if !limited && (!(200..300).contains(&status) || code != 2000) {
        return Err(code.to_string());
    }
    if !login {
        return Ok(Value::Null);
    }
    let data = &envelope["data"];
    let user = &data["user"];
    let required = |value: &Value| {
        value
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned)
            .ok_or("invalid response")
    };
    let mut result = json!({
        "handle": required(&data["access_token"])?,
        "accountId": required(&user["id"])?,
        "email": required(&user["email"])?,
        "username": user["username"].as_str(),
    });
    if limited {
        let info: DeviceLimitInfo =
            serde_json::from_value(data.clone()).map_err(|_| "invalid limit")?;
        result["limitInfo"] = json!(info);
    } else {
        result["refreshToken"] = json!(required(&data["refresh_token"])?);
    }
    Ok(result)
}

#[cfg(target_env = "ohos")]
#[tauri::command]
pub async fn ohos_account(
    request: Request,
    identity: tauri::State<'_, crate::device_activation::DeviceIdentityState>,
) -> Result<Value, String> {
    use crate::common::console;
    if crate::ohos_window::ohos_handheld().await? {
        return Err("invalid_device".into());
    }
    let (route, body) = build_request(request, || json!(identity.payload()))?;
    let res = console::client()
        .post(format!("{}{route}", console::api_base_url()))
        .json(&body)
        .send()
        .await
        .map_err(|_| "network")?;
    let status = res.status().as_u16();
    let envelope = res.json::<Value>().await.map_err(|_| "network")?;
    response(status, envelope, body.get("device").is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(fields: Value) -> Result<(&'static str, Value), String> {
        build_request(
            serde_json::from_value(fields).map_err(|_| "bad input")?,
            || json!({"platform":"ohos","fingerprint":"native"}),
        )
    }

    #[test]
    fn only_native_pc_identity_is_accepted() {
        for action in ["login", "loginCode", "register"] {
            let mut fields =
                json!({"email":"pc@example.com","verification":"challenge","action":action});
            if action != "loginCode" {
                fields["password"] = json!("example password");
            }
            if action != "login" {
                fields["code"] = json!("123456");
            }
            if action == "register" {
                fields["consent"] = json!(true);
            }
            let (route, payload) = request(fields.clone()).unwrap();
            assert_eq!(payload["device"]["platform"], "ohos");
            assert_eq!(payload["turnstile_token"], "challenge");
            assert!(payload.get("mobile").is_none());
            if action == "register" {
                assert_eq!(route, "/api/auth/register");
                assert_eq!(payload["product"], "sqlkit");
                fields["consent"] = json!(false);
                assert!(request(fields.clone()).is_err());
                fields["consent"] = json!(true);
            } else {
                assert_eq!(route, "/api/auth/login");
            }
            fields["verification"] = json!(" ");
            assert!(request(fields.clone()).is_err());
            fields["verification"] = json!("challenge");
            fields["device"] = json!({"platform":"other"});
            assert!(request(fields).is_err());
        }
        assert!(request(json!({"action":"provider","provider":"apple"})).is_err());
    }

    #[test]
    fn mail_actions_carry_no_device_or_login_data() {
        for (register, kind) in [(true, "REGISTER"), (false, "LOGIN")] {
            let (route, body) =
                request(json!({"action":"code","email":"pc@example.com","register":register}))
                    .unwrap();
            assert_eq!(route, "/api/accounts/mailer");
            assert_eq!(body, json!({"email":"pc@example.com","email_type":kind}));
        }
        assert_eq!(
            request(json!({"action":"reset","email":"pc@example.com"}))
                .unwrap()
                .0,
            "/api/auth/forgot-password"
        );
        assert_eq!(
            response(
                200,
                json!({"code":2000,"data":{"access_token":"secret"}}),
                false
            )
            .unwrap(),
            Value::Null
        );
    }

    #[test]
    fn login_needs_a_lease_or_a_valid_replacement_offer() {
        let mut data =
            json!({"access_token":"access","user":{"id":"user","email":"pc@example.com"}});
        assert!(response(200, json!({"code":2000,"data":data}), true).is_err());
        assert!(response(400, json!({"code":5030,"data":data}), true).is_err());
        data["refresh_token"] = json!("lease");
        let result = response(200, json!({"code":2000,"data":data}), true).unwrap();
        assert_eq!(result["refreshToken"], "lease");
        assert_eq!(result["handle"], "access");
        data["limit"] = json!(3);
        data["used"] = json!(3);
        let offer = response(400, json!({"code":5030,"data":data}), true).unwrap();
        assert!(offer.get("refreshToken").is_none());
        assert_eq!(offer["limitInfo"]["limit"], 3);
        assert!(!offer["limitInfo"].to_string().contains("lease"));
        assert_eq!(
            response(400, json!({"code":4001,"data":data}), true).unwrap_err(),
            "4001"
        );
    }
}
