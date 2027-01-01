use serde::{Deserialize, Serialize};
use serde_json::Value;

const ULTIMATE: &str = "geekfun-data-studio-ultimate";

/// Display only. Access checks continue to use the server's entitlement dates.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Billing {
    Trial {
        until: String,
    },
    Subscription {
        huawei: bool,
        trial: bool,
        renews: Option<bool>,
        until: Option<String>,
    },
    Lifetime,
    Ended,
    Pending,
    Unknown,
}

fn date(value: &Value) -> Option<String> {
    let raw = value.as_str()?;
    super::parse_rfc3339_ms(raw).map(|_| raw.to_owned())
}

fn grant_summary(grant: &Value) -> Billing {
    let until = date(&grant["expiresAt"]);
    if grant["source"] == "trial" {
        return until.map_or(Billing::Unknown, |until| Billing::Trial { until });
    }
    if grant["plan"] == "LIFETIME" {
        return Billing::Lifetime;
    }
    Billing::Subscription {
        huawei: grant["source"] == "huawei",
        trial: grant["trial"] == true,
        renews: grant["renews"].as_bool(),
        until,
    }
}

pub(super) fn summary(payload: &Value) -> Option<Billing> {
    if let Some(grants) = payload["grants"].as_array() {
        // Handheld devices return individual grants. A parallel free trial must
        // never conceal a paid subscription or its renewal information.
        let grant = grants
            .iter()
            .filter(|g| g["productId"] == ULTIMATE)
            .max_by_key(|g| {
                (
                    g["source"] != "trial",
                    g["plan"] != "LIFETIME",
                    g["renews"] == true,
                    g["source"] == "huawei",
                )
            });
        return grant.map(grant_summary);
    }

    let sub = &payload["subscription"];
    if sub["productId"] == ULTIMATE {
        match sub["status"].as_str() {
            Some("active" | "trialing") => {
                if sub["plan"] == "LIFETIME" {
                    return Some(Billing::Lifetime);
                }
                let renews = if date(&sub["cancelScheduledAt"]).is_some()
                    || date(&sub["canceledAt"]).is_some()
                {
                    Some(false)
                } else {
                    date(&sub["nextBillingDate"]).map(|_| true)
                };
                return Some(Billing::Subscription {
                    huawei: sub["provider"] == "huawei",
                    trial: sub["status"] == "trialing",
                    renews,
                    until: date(&sub["currentPeriodEnd"]),
                });
            }
            Some("pending_checkout") => {}
            _ => return Some(Billing::Unknown),
        }
    }
    if payload["pendingStore"] == true {
        return Some(Billing::Pending);
    }
    let trial = &payload["trial"];
    if trial["productId"] == ULTIMATE && trial["status"] == "trialing" {
        return Some(
            date(&trial["trialEnd"]).map_or(Billing::Unknown, |until| Billing::Trial { until }),
        );
    }
    (payload["canceledSubscription"]["productId"] == ULTIMATE).then_some(Billing::Ended)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const END: &str = "2099-04-01T00:00:00Z";

    #[test]
    fn standalone_trial_differs_from_a_store_trial_and_never_masks_a_subscription() {
        let mut payload =
            json!({"trial":{"productId":ULTIMATE,"status":"trialing","trialEnd":END}});
        assert_eq!(
            summary(&payload),
            Some(Billing::Trial { until: END.into() })
        );
        payload["subscription"] = json!({"productId":ULTIMATE,"provider":"huawei","status":"trialing","currentPeriodEnd":END});
        assert_eq!(
            summary(&payload),
            Some(Billing::Subscription {
                huawei: true,
                trial: true,
                renews: None,
                until: Some(END.into())
            })
        );
        payload["subscription"]["status"] = json!("active");
        payload["subscription"]["nextBillingDate"] = json!(END);
        assert_eq!(
            summary(&payload),
            Some(Billing::Subscription {
                huawei: true,
                trial: false,
                renews: Some(true),
                until: Some(END.into())
            })
        );
        payload["subscription"]["cancelScheduledAt"] = json!("2027-01-01T00:00:00Z");
        assert_eq!(
            summary(&payload),
            Some(Billing::Subscription {
                huawei: true,
                trial: false,
                renews: Some(false),
                until: Some(END.into())
            })
        );
    }

    #[test]
    fn handheld_prefers_the_purchased_grant_and_ignores_unrelated_products() {
        let mut payload = json!({"grants":[
            {"productId":"other","source":"huawei","renews":true},
            {"productId":ULTIMATE,"source":"trial","expiresAt":END,"trial":true}
        ]});
        assert_eq!(
            summary(&payload),
            Some(Billing::Trial { until: END.into() })
        );
        payload["grants"]
            .as_array_mut()
            .unwrap()
            .push(json!({"productId":ULTIMATE,"source":"huawei","expiresAt":END,"renews":false}));
        assert_eq!(
            summary(&payload),
            Some(Billing::Subscription {
                huawei: true,
                trial: false,
                renews: Some(false),
                until: Some(END.into())
            })
        );
    }

    #[test]
    fn no_renewal_claim_from_an_expiry_alone() {
        assert_eq!(summary(&json!({"ultimateExpiresAt":END})), None);
        assert_eq!(summary(&Value::Null), None);
        assert_eq!(
            summary(&json!({"pendingStore":true})),
            Some(Billing::Pending)
        );
        assert_eq!(
            summary(&json!({"canceledSubscription":{"productId":ULTIMATE}})),
            Some(Billing::Ended)
        );
        assert_eq!(
            summary(
                &json!({"subscription":{"productId":ULTIMATE,"status":"active","plan":"LIFETIME"}})
            ),
            Some(Billing::Lifetime)
        );
    }
}
