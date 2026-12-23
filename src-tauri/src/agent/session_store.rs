use serde::{Deserialize, Serialize};
use tauri::State;

use data_studio_agent::storage::db::AgentDb;
use data_studio_agent::traits::CancelMap;

#[derive(Default)]
pub(crate) struct SessionRunGate(pub tokio::sync::Mutex<()>);

fn ensure_session_open_inner(conn: &rusqlite::Connection, session_id: &str) -> Result<(), String> {
    let open: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM agent_sessions WHERE id = ?1 AND archived_at IS NULL)",
            [session_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    open.then_some(())
        .ok_or_else(|| "session_unavailable".to_string())
}

pub(crate) async fn prepare_session_run(
    db: &AgentDb,
    session_id: &str,
    auto_title: Option<String>,
) -> Result<(), String> {
    let db = db.clone();
    let session_id = session_id.to_string();
    tokio::task::spawn_blocking(move || {
        let conn = db.0.lock().map_err(|error| error.to_string())?;
        ensure_session_open_inner(&conn, &session_id)?;
        if let Some(title) = auto_title {
            if let Err(error) = rename_session_inner(&conn, &session_id, &title, false) {
                log::warn!("Failed to persist conversation title: {error}");
            }
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSessionRow {
    pub id: String,
    pub title: String,
    pub status: String,
    pub sources: String,
    pub permissions_mode: String,
    pub model_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub pinned_at: Option<i64>,
    pub archived_at: Option<i64>,
    pub title_customized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentMessageRow {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<AgentToolCallRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentToolCallRow {
    pub id: String,
    pub tool_name: String,
    pub arguments: String,
    pub status: String,
    pub result: Option<String>,
    pub denial: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfirmationRuleRow {
    pub id: String,
    pub session_id: String,
    pub tool_name: String,
    pub action: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttachedSourceRow {
    pub id: String,
    pub kind: String,
    pub alias: Option<String>,
    pub name: Option<String>,
    pub database_type: Option<String>,
    pub file_type: Option<String>,
    pub file_path: Option<String>,
    pub connection_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

async fn with_session_db<T: Send + 'static>(
    db: &AgentDb,
    work: impl FnOnce(&mut rusqlite::Connection) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let db = db.clone();
    tokio::task::spawn_blocking(move || {
        let mut conn = db.0.lock().map_err(|error| error.to_string())?;
        work(&mut conn)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn load_agent_sessions(
    agent_db: State<'_, AgentDb>,
) -> Result<Vec<AgentSessionRow>, String> {
    with_session_db(agent_db.inner(), move |conn| {
        let mut stmt = conn
            .prepare("SELECT id, title, status, sources, permissions_mode, model_id, created_at, updated_at, pinned_at, archived_at, title_customized FROM agent_sessions ORDER BY updated_at DESC")
            .map_err(|e| format!("Failed to prepare: {}", e))?;

        let sessions = stmt
            .query_map([], |row| {
                Ok(AgentSessionRow {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    status: row.get(2)?,
                    sources: row.get(3)?,
                    permissions_mode: row.get(4)?,
                    model_id: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                    pinned_at: row.get(8)?,
                    archived_at: row.get(9)?,
                    title_customized: row.get(10)?,
                })
            })
            .map_err(|e| format!("Failed to query: {}", e))?
            .collect::<Result<_, _>>()
            .map_err(|error| error.to_string())?;

        Ok(sessions)
    })
    .await
}

#[tauri::command]
pub async fn create_agent_session(
    agent_db: State<'_, AgentDb>,
    title: String,
    sources: Option<String>,
    permissions_mode: Option<String>,
    model_id: Option<String>,
    title_customized: Option<bool>,
) -> Result<AgentSessionRow, String> {
    with_session_db(agent_db.inner(), move |conn| {
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();
        let sources_str = sources.unwrap_or_else(|| "[]".to_string());
        let perm_mode = permissions_mode.unwrap_or_else(|| "Ask".to_string());
        let title_customized = title_customized.unwrap_or(false) && !title.trim().is_empty();

        conn.execute(
            "INSERT INTO agent_sessions (id, title, status, sources, permissions_mode, model_id, created_at, updated_at, title_customized) VALUES (?1, ?2, 'idle', ?3, ?4, ?5, ?6, ?7, ?8)",
            rusqlite::params![id, title, sources_str, perm_mode, model_id, now, now, title_customized],
        )
        .map_err(|e| format!("Failed to insert: {}", e))?;

        Ok(AgentSessionRow {
            id,
            title,
            status: "idle".to_string(),
            sources: sources_str,
            permissions_mode: perm_mode,
            model_id,
            created_at: now,
            updated_at: now,
            pinned_at: None,
            archived_at: None,
            title_customized,
        })
    })
    .await
}

#[tauri::command]
pub async fn update_session_status(
    agent_db: State<'_, AgentDb>,
    session_id: String,
    status: String,
) -> Result<(), String> {
    with_session_db(agent_db.inner(), move |conn| {
        conn.execute(
            "UPDATE agent_sessions SET status = ?1 WHERE id = ?2",
            rusqlite::params![status, session_id],
        )
        .map_err(|e| format!("Failed to update: {}", e))?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn update_session_meta(
    agent_db: State<'_, AgentDb>,
    session_id: String,
    sources: Option<String>,
    permissions_mode: Option<String>,
    model_id: Option<String>,
) -> Result<(), String> {
    with_session_db(agent_db.inner(), move |conn| {
        ensure_session_open_inner(conn, &session_id)?;
        if let Some(ref s) = sources {
            conn.execute(
                "UPDATE agent_sessions SET sources = ?1 WHERE id = ?2",
                rusqlite::params![s, session_id],
            )
            .map_err(|e| format!("Failed to update sources: {}", e))?;
        }
        if let Some(ref pm) = permissions_mode {
            conn.execute(
                "UPDATE agent_sessions SET permissions_mode = ?1 WHERE id = ?2",
                rusqlite::params![pm, session_id],
            )
            .map_err(|e| format!("Failed to update permissions_mode: {}", e))?;
        }
        if let Some(ref m) = model_id {
            conn.execute(
                "UPDATE agent_sessions SET model_id = ?1 WHERE id = ?2",
                rusqlite::params![m, session_id],
            )
            .map_err(|e| format!("Failed to update model_id: {}", e))?;
        }

        Ok(())
    })
    .await
}

fn rename_session_inner(
    conn: &rusqlite::Connection,
    session_id: &str,
    title: &str,
    customized: bool,
) -> Result<Option<String>, String> {
    let normalized = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let title = if customized {
        normalized
            .chars()
            .take(120)
            .collect::<String>()
            .trim_end()
            .to_owned()
    } else {
        normalized
    };
    if title.is_empty() {
        return Err("Conversation title is empty".into());
    }
    let changed = conn
        .execute(
            "UPDATE agent_sessions SET title = ?1, title_customized = ?2
         WHERE id = ?3 AND (?2 OR (title_customized = 0 AND archived_at IS NULL))",
            rusqlite::params![title, customized, session_id],
        )
        .map_err(|error| error.to_string())?;
    Ok((changed == 1).then_some(title))
}

#[tauri::command]
pub async fn rename_agent_session(
    agent_db: State<'_, AgentDb>,
    session_id: String,
    title: String,
    customized: bool,
) -> Result<Option<String>, String> {
    with_session_db(agent_db.inner(), move |conn| {
        rename_session_inner(conn, &session_id, &title, customized)
    })
    .await
}

fn set_pinned_inner(
    conn: &rusqlite::Connection,
    session_id: &str,
    pinned_at: Option<i64>,
) -> Result<Option<i64>, String> {
    let changed = conn
        .execute(
            "UPDATE agent_sessions SET pinned_at = ?1 WHERE id = ?2 AND archived_at IS NULL",
            rusqlite::params![pinned_at, session_id],
        )
        .map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("session_unavailable".into());
    }
    Ok(pinned_at)
}

#[tauri::command]
pub async fn set_session_pinned(
    agent_db: State<'_, AgentDb>,
    session_id: String,
    pinned: bool,
) -> Result<Option<i64>, String> {
    with_session_db(agent_db.inner(), move |conn| {
        set_pinned_inner(conn, &session_id, pinned.then(now_ms))
    })
    .await
}

fn set_archived_inner(
    conn: &rusqlite::Connection,
    session_id: &str,
    archived_at: Option<i64>,
) -> Result<Option<i64>, String> {
    conn.query_row(
        "UPDATE agent_sessions
         SET archived_at = CASE WHEN ?1 IS NULL THEN NULL ELSE COALESCE(archived_at, ?1) END,
             pinned_at = CASE WHEN ?1 IS NULL THEN pinned_at ELSE NULL END,
             status = CASE WHEN ?1 IS NOT NULL AND status IN ('running', 'waiting_confirmation')
                 THEN 'idle' ELSE status END
         WHERE id = ?2 RETURNING archived_at",
        rusqlite::params![archived_at, session_id],
        |row| row.get(0),
    )
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn set_session_archived(
    agent_db: State<'_, AgentDb>,
    run_gate: State<'_, SessionRunGate>,
    cancel_map: State<'_, CancelMap>,
    session_id: String,
    archived: bool,
) -> Result<Option<i64>, String> {
    let _admission = run_gate.0.lock().await;
    let db = agent_db.inner().clone();
    let id = session_id.clone();
    let archived_at = tokio::task::spawn_blocking(move || {
        let conn = db.0.lock().map_err(|error| error.to_string())?;
        set_archived_inner(&conn, &id, archived.then(now_ms))
    })
    .await
    .map_err(|error| error.to_string())??;
    if archived {
        if let Err(error) =
            data_studio_agent::loop_runner::cancel_agent_loop(&session_id, &cancel_map)
        {
            log::error!("Failed to cancel archived conversation: {error}");
        }
    }
    Ok(archived_at)
}

fn purge_archived_inner(
    conn: &mut rusqlite::Connection,
    retention_days: u32,
    now: i64,
) -> Result<Vec<String>, String> {
    if retention_days == 0 {
        return Ok(Vec::new());
    }
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let cutoff = now.saturating_sub(i64::from(retention_days) * 86_400_000);
    let ids = {
        let mut stmt = tx
            .prepare(
                "DELETE FROM agent_sessions
             WHERE archived_at <= ?1 AND pinned_at IS NULL RETURNING id",
            )
            .map_err(|error| error.to_string())?;
        let rows = stmt
            .query_map([cutoff], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        rows.collect::<rusqlite::Result<Vec<String>>>()
            .map_err(|error| error.to_string())?
    };
    tx.commit().map_err(|error| error.to_string())?;
    Ok(ids)
}

#[tauri::command]
pub async fn purge_expired_archived_sessions(
    agent_db: State<'_, AgentDb>,
    retention_days: u32,
) -> Result<Vec<String>, String> {
    with_session_db(agent_db.inner(), move |conn| {
        purge_archived_inner(conn, retention_days, now_ms())
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_agent_session(
    agent_db: State<'_, AgentDb>,
    run_gate: State<'_, SessionRunGate>,
    cancel_map: State<'_, CancelMap>,
    session_id: String,
) -> Result<(), String> {
    let _admission = run_gate.0.lock().await;
    data_studio_agent::loop_runner::cancel_agent_loop(&session_id, &cancel_map)?;
    let db = agent_db.inner().clone();
    tokio::task::spawn_blocking(move || {
        let conn = db.0.lock().map_err(|error| error.to_string())?;
        conn.execute("DELETE FROM agent_sessions WHERE id = ?1", [session_id])
            .map_err(|error| error.to_string())?;
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn clear_session_inner(
    conn: &mut rusqlite::Connection,
    session_id: &str,
    now: i64,
) -> Result<(), String> {
    ensure_session_open_inner(conn, session_id)?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM agent_messages WHERE session_id = ?1",
        [session_id],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "UPDATE agent_sessions SET status = 'idle' WHERE id = ?1",
        [session_id],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "UPDATE agent_sessions SET updated_at = ?2, title = CASE WHEN title_customized THEN title ELSE '' END
         WHERE id = ?1",
        rusqlite::params![session_id, now],
    ).map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn clear_agent_session_messages(
    agent_db: State<'_, AgentDb>,
    session_id: String,
) -> Result<(), String> {
    with_session_db(agent_db.inner(), move |conn| {
        clear_session_inner(conn, &session_id, now_ms())
    })
    .await
}

#[tauri::command]
pub async fn load_session_messages(
    agent_db: State<'_, AgentDb>,
    session_id: String,
) -> Result<Vec<AgentMessageRow>, String> {
    with_session_db(agent_db.inner(), move |conn| {
        load_session_history(conn, &session_id)
    })
    .await
}

fn load_session_history(
    conn: &rusqlite::Connection,
    session_id: &str,
) -> Result<Vec<AgentMessageRow>, String> {
    let mut stmt = conn
        .prepare("SELECT id, session_id, role, content, created_at FROM agent_messages WHERE session_id = ?1 ORDER BY rowid ASC")
        .map_err(|e| format!("Failed to prepare: {}", e))?;

    let mut messages: Vec<AgentMessageRow> = stmt
        .query_map(rusqlite::params![session_id], |row| {
            Ok(AgentMessageRow {
                id: row.get(0)?,
                session_id: row.get(1)?,
                role: row.get(2)?,
                content: row.get(3)?,
                created_at: row.get(4)?,
                tool_calls: Vec::new(),
            })
        })
        .map_err(|e| format!("Failed to query: {}", e))?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;

    let results: std::collections::HashMap<String, String> = messages
        .iter()
        .filter(|message| message.role == "tool")
        .filter_map(|message| {
            let value: serde_json::Value = serde_json::from_str(&message.content).ok()?;
            Some((
                value["tool_call_id"].as_str()?.to_owned(),
                value["content"].as_str()?.to_owned(),
            ))
        })
        .collect();
    let mut stmt = conn.prepare("SELECT t.message_id, t.id, t.tool_name, t.arguments, t.status, (SELECT full_result FROM tool_result_store r WHERE r.tool_call_id=t.id ORDER BY r.rowid DESC LIMIT 1) FROM agent_tool_calls t WHERE t.session_id=?1 ORDER BY t.rowid ASC").map_err(|e| e.to_string())?;
    let calls = stmt
        .query_map([session_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                AgentToolCallRow {
                    id: row.get(1)?,
                    tool_name: row.get(2)?,
                    arguments: row.get(3)?,
                    status: row.get(4)?,
                    result: row.get(5)?,
                    denial: None,
                },
            ))
        })
        .map_err(|e| e.to_string())?;
    for call in calls {
        let (message_id, mut call) = call.map_err(|e| e.to_string())?;
        call.result = if call.status == "completed" {
            call.result.or_else(|| results.get(&call.id).cloned())
        } else {
            results.get(&call.id).cloned().or(call.result)
        };
        if call.status == "failed" && call.result.as_deref() == Some("Tool call was cancelled.") {
            call.status = "interrupted".into();
        }
        if call.status == "denied" {
            let denial = crate::ai_permissions::AccessDenial::from_message(
                call.result.as_deref().unwrap_or("Access denied"),
            );
            if matches!(denial.kind.as_str(), "unavailable" | "invalid_input") {
                call.status = "failed".into();
            }
            call.result = Some(denial.message.clone());
            call.denial = Some(serde_json::to_value(denial).map_err(|e| e.to_string())?);
        }
        if let Some(message) = messages.iter_mut().find(|message| message.id == message_id) {
            message.tool_calls.push(call);
        }
    }

    Ok(messages)
}

#[tauri::command]
pub async fn load_confirmation_rules(
    agent_db: State<'_, AgentDb>,
    session_id: String,
) -> Result<Vec<ConfirmationRuleRow>, String> {
    with_session_db(agent_db.inner(), move |conn| {
        let mut stmt = conn
            .prepare("SELECT id, session_id, tool_name, action, created_at FROM confirmation_rules WHERE session_id = ?1 ORDER BY created_at")
            .map_err(|e| format!("Failed to prepare: {}", e))?;

        let rules = stmt
            .query_map(rusqlite::params![session_id], |row| {
                Ok(ConfirmationRuleRow {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    tool_name: row.get(2)?,
                    action: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| format!("Failed to query: {}", e))?
            .collect::<Result<_, _>>()
            .map_err(|error| error.to_string())?;

        Ok(rules)
    })
    .await
}

#[tauri::command]
pub async fn save_confirmation_rule(
    agent_db: State<'_, AgentDb>,
    session_id: String,
    tool_name: String,
    action: String,
) -> Result<ConfirmationRuleRow, String> {
    with_session_db(agent_db.inner(), move |conn| {
        ensure_session_open_inner(conn, &session_id)?;
        if !matches!(action.as_str(), "allow" | "deny") || tool_name.trim().is_empty() {
            return Err("Invalid confirmation rule".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();

        conn.execute(
            "INSERT OR REPLACE INTO confirmation_rules (id, session_id, tool_name, action, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![id, session_id, tool_name, action, now],
        )
        .map_err(|e| format!("Failed to save rule: {}", e))?;

        Ok(ConfirmationRuleRow {
            id,
            session_id,
            tool_name,
            action,
            created_at: now,
        })
    })
    .await
}

#[tauri::command]
pub async fn delete_confirmation_rule(
    agent_db: State<'_, AgentDb>,
    id: String,
) -> Result<(), String> {
    with_session_db(agent_db.inner(), move |conn| {
        conn.execute(
            "DELETE FROM confirmation_rules WHERE id = ?1",
            rusqlite::params![id],
        )
        .map_err(|e| format!("Failed to delete: {}", e))?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn clear_session_confirmation_rules(
    agent_db: State<'_, AgentDb>,
    session_id: String,
) -> Result<(), String> {
    with_session_db(agent_db.inner(), move |conn| {
        conn.execute(
            "DELETE FROM confirmation_rules WHERE session_id = ?1",
            rusqlite::params![session_id],
        )
        .map_err(|e| format!("Failed to clear: {}", e))?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn load_attached_sources(
    agent_db: State<'_, AgentDb>,
) -> Result<Vec<AttachedSourceRow>, String> {
    with_session_db(agent_db.inner(), |conn| load_attached_sources_inner(conn)).await
}

fn load_attached_sources_inner(
    conn: &rusqlite::Connection,
) -> Result<Vec<AttachedSourceRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, kind, alias, name, database_type, file_type, file_path,
                    CAST(connection_id AS TEXT), created_at, updated_at
             FROM attached_sources ORDER BY updated_at DESC",
        )
        .map_err(|e| format!("Failed to prepare: {}", e))?;

    let sources = stmt
        .query_map([], |row| {
            Ok(AttachedSourceRow {
                id: row.get(0)?,
                kind: row.get(1)?,
                alias: row.get(2)?,
                name: row.get(3)?,
                database_type: row.get(4)?,
                file_type: row.get(5)?,
                file_path: row.get(6)?,
                connection_id: row.get(7)?,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        })
        .map_err(|e| format!("Failed to query: {}", e))?
        .collect::<Result<_, _>>()
        .map_err(|error| error.to_string())?;

    Ok(sources)
}

#[tauri::command]
pub async fn save_attached_source(
    agent_db: State<'_, AgentDb>,
    id: String,
    kind: String,
    alias: Option<String>,
    name: Option<String>,
    database_type: Option<String>,
    file_type: Option<String>,
    file_path: Option<String>,
    connection_id: Option<String>,
) -> Result<AttachedSourceRow, String> {
    with_session_db(agent_db.inner(), move |conn| {
        let now = now_ms();

        conn.execute(
            "INSERT OR REPLACE INTO attached_sources (id, kind, alias, name, database_type, file_type, file_path, connection_id, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, COALESCE((SELECT created_at FROM attached_sources WHERE id = ?1), ?9), ?10)",
            rusqlite::params![id, kind, alias, name, database_type, file_type, file_path, connection_id, now, now],
        )
        .map_err(|e| format!("Failed to save: {}", e))?;

        Ok(AttachedSourceRow {
            id,
            kind,
            alias,
            name,
            database_type,
            file_type,
            file_path,
            connection_id,
            created_at: now,
            updated_at: now,
        })
    })
    .await
}

#[tauri::command]
pub async fn delete_attached_source(
    agent_db: State<'_, AgentDb>,
    id: String,
) -> Result<(), String> {
    with_session_db(agent_db.inner(), move |conn| {
        conn.execute(
            "DELETE FROM attached_sources WHERE id = ?1",
            rusqlite::params![id],
        )
        .map_err(|e| format!("Failed to delete: {}", e))?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn migrate_session_metadata(
    agent_db: State<'_, AgentDb>,
    session_meta: String,
    confirmation_rules: String,
    _attached_sources: String,
) -> Result<(), String> {
    with_session_db(agent_db.inner(), move |conn| {
        // Parse and migrate session metadata from localStorage format
        if let Ok(meta) =
            serde_json::from_str::<std::collections::HashMap<String, serde_json::Value>>(&session_meta)
        {
            for (session_id, data) in &meta {
                let title = data
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Migrated Session");
                let sources = data
                    .get("sources")
                    .map(|v| v.to_string())
                    .unwrap_or_else(|| "[]".to_string());
                let now = now_ms();
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO agent_sessions (id, title, status, sources, created_at, updated_at) VALUES (?1, ?2, 'idle', ?3, ?4, ?5)",
                    rusqlite::params![session_id, title, sources, now, now],
                );
            }
        }

        // Parse and migrate confirmation rules
        if let Ok(rules) = serde_json::from_str::<Vec<serde_json::Value>>(&confirmation_rules) {
            for rule in &rules {
                let session_id = rule.get("sessionId").and_then(|v| v.as_str()).unwrap_or("");
                let tool_name = rule.get("toolName").and_then(|v| v.as_str()).unwrap_or("");
                let action = rule
                    .get("action")
                    .and_then(|v| v.as_str())
                    .unwrap_or("deny");
                let action = match action {
                    "allow" | "allow_always" => "allow",
                    _ => "deny",
                };
                let now = now_ms();
                let id = uuid::Uuid::new_v4().to_string();
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO confirmation_rules (id, session_id, tool_name, action, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    rusqlite::params![id, session_id, tool_name, action, now],
                );
            }
        }

        Ok(())
    })
    .await
}

#[cfg(test)]
mod history_tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    #[test]
    fn desktop_v2_upgrade_preserves_history_and_recovers_only_unfinished_work() {
        let db = data_studio_agent::storage::db::open(std::path::Path::new(":memory:")).unwrap();
        // Desktop schema v2 had pin/archive metadata but no scope or audit table.
        db.0.lock().unwrap().execute_batch(
            "CREATE TABLE agent_sessions (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
                sources TEXT NOT NULL DEFAULT '[]', permissions_mode TEXT NOT NULL DEFAULT 'Ask',
                model_id TEXT, pinned_at INTEGER, archived_at INTEGER, title_customized INTEGER NOT NULL DEFAULT 0
             );
             CREATE TABLE confirmation_rules (
                id TEXT PRIMARY KEY, session_id TEXT NOT NULL, tool_name TEXT NOT NULL,
                action TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(session_id, tool_name)
             );
             INSERT INTO agent_sessions (id,title,status,created_at,updated_at,pinned_at,title_customized)
                VALUES ('chat','Saved','waiting_confirmation',1,2,3,1);
             INSERT INTO agent_sessions (id,title,status,created_at,updated_at,archived_at)
                VALUES ('past','Archived','idle',1,2,4);
             INSERT INTO confirmation_rules VALUES ('rule','chat','read','allow_always',1);
             PRAGMA user_version = 2;",
        ).unwrap();
        crate::db::initialize_agent_db(&db).unwrap();
        db.0.lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO agent_messages VALUES ('m','chat','assistant','Previous',5);
             INSERT INTO agent_tool_calls VALUES ('t','m','chat','read','{}','executing',6);
             INSERT INTO agent_tool_calls VALUES ('c','m','chat','read','{}','completed',7);",
            )
            .unwrap();
        crate::db::initialize_agent_db(&db).unwrap();
        crate::db::initialize_agent_db(&db).unwrap();

        let conn = db.0.lock().unwrap();
        let count = |sql: &str| conn.query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
        assert_eq!(count("PRAGMA user_version"), 3);
        assert_eq!(count("SELECT COUNT(*) FROM agent_sessions WHERE id='chat' AND scope_id IS NULL
            AND title='Saved' AND title_customized=1 AND pinned_at=3 AND status='idle' AND updated_at=2"), 1);
        assert_eq!(
            count("SELECT COUNT(*) FROM agent_sessions WHERE id='past' AND archived_at=4"),
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM agent_messages WHERE content='Previous'"),
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM agent_tool_calls WHERE id='t' AND status='interrupted'"),
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM agent_tool_calls WHERE id='c' AND status='completed'"),
            1
        );
        assert_eq!(count("SELECT COUNT(*) FROM agent_audit_log"), 0);
        assert_eq!(
            count("SELECT COUNT(*) FROM confirmation_rules WHERE id='rule' AND action='allow'"),
            1
        );
    }

    #[test]
    fn attached_sources_restore_numeric_text_and_null_connection_ids() {
        let db = data_studio_agent::storage::db::open(std::path::Path::new(":memory:")).unwrap();
        data_studio_agent::storage::db::migrate(&db).unwrap();
        let conn = db.0.lock().unwrap();
        conn.execute_batch(
            "INSERT INTO attached_sources (id, kind, alias, name, connection_id, created_at, updated_at)
             VALUES ('a', 'database', 'a', 'Numeric', '42', 1, 3),
                    ('b', 'database', 'b', 'Text', 'db-42', 1, 2),
                    ('c', 'file', 'c', 'File', NULL, 1, 1);",
        )
        .unwrap();

        let sources = load_attached_sources_inner(&conn).unwrap();
        let ids: Vec<_> = sources.iter().map(|s| s.connection_id.as_deref()).collect();
        assert_eq!(ids, [Some("42"), Some("db-42"), None]);
    }

    #[test]
    fn startup_interrupts_queued_tools_and_canonicalizes_confirmation_rules() {
        let db = AgentDb(Arc::new(Mutex::new(
            rusqlite::Connection::open_in_memory().unwrap(),
        )));
        data_studio_agent::storage::db::migrate(&db).unwrap();
        let conn = db.0.lock().unwrap();
        conn.execute_batch("INSERT INTO agent_sessions (id,title,status,created_at,updated_at) VALUES ('s','Chat','waiting_confirmation',1,2);
          INSERT INTO agent_messages(id,session_id,role,content,created_at) VALUES ('m','s','assistant','',1);
          INSERT INTO confirmation_rules(id,session_id,tool_name,action,created_at) VALUES ('r','s','read','unexpected',1);").unwrap();
        for status in ["pending", "approved", "executing", "done"] {
            conn.execute("INSERT INTO agent_tool_calls(id,message_id,session_id,tool_name,arguments,status,created_at) VALUES (?1,'m','s','read','{}',?1,1)",[status]).unwrap();
        }
        drop(conn);
        crate::db::initialize_agent_db(&db).unwrap();
        crate::db::initialize_agent_db(&db).unwrap();
        let conn = db.0.lock().unwrap();
        let counts: (i64,String,String) = conn.query_row("SELECT COUNT(*), (SELECT status FROM agent_sessions), (SELECT action FROM confirmation_rules) FROM agent_tool_calls WHERE status='interrupted'",[],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?))).unwrap();
        assert_eq!(counts, (3, "idle".into(), "deny".into()));
    }

    #[tokio::test]
    async fn conversation_migration_preserves_history_and_tracks_message_activity() {
        use data_studio_agent::storage::{db, session_store::SqliteSessionStore};
        use data_studio_agent::traits::SessionStore;
        let connection = rusqlite::Connection::open_in_memory().unwrap();
        connection
            .execute_batch("PRAGMA foreign_keys = ON;")
            .unwrap();
        let db = AgentDb(std::sync::Arc::new(std::sync::Mutex::new(connection)));
        db::migrate(&db).unwrap();
        db.0.lock().unwrap().execute(
            "INSERT INTO agent_sessions (id,title,created_at,updated_at) VALUES ('chat','New Chat',1,2)",
            [],
        ).unwrap();
        crate::db::initialize_agent_db(&db).unwrap();
        crate::db::initialize_agent_db(&db).unwrap();
        assert!(db::get_schema_version(&db).unwrap() >= 3);

        let store = SqliteSessionStore::new(db.clone());
        store
            .update_session_status("chat", "running")
            .await
            .unwrap();
        {
            let conn = db.0.lock().unwrap();
            let migrated: (String, i64, bool, Option<i64>, Option<i64>) = conn.query_row(
                "SELECT title, updated_at, title_customized, pinned_at, archived_at FROM agent_sessions WHERE id='chat'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            ).unwrap();
            assert_eq!(migrated, ("New Chat".to_string(), 2, false, None, None));
        }
        store
            .write_message("message", "chat", "user", "Hello")
            .await
            .unwrap();
        let mut conn = db.0.lock().unwrap();
        let timestamp: i64 = conn
            .query_row(
                "SELECT updated_at FROM agent_sessions WHERE id='chat'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(timestamp > 2);
        rename_session_inner(&conn, "chat", "My  title", true).unwrap();
        assert_eq!(
            rename_session_inner(&conn, "chat", "Automatic", false).unwrap(),
            None
        );
        set_pinned_inner(&conn, "chat", Some(10)).unwrap();
        assert_eq!(
            set_archived_inner(&conn, "chat", Some(20)).unwrap(),
            Some(20)
        );
        assert_eq!(
            set_archived_inner(&conn, "chat", Some(30)).unwrap(),
            Some(20)
        );
        assert!(ensure_session_open_inner(&conn, "chat").is_err());
        let archived: (i64, Option<i64>, String) = conn
            .query_row(
                "SELECT updated_at, pinned_at, status FROM agent_sessions WHERE id='chat'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(archived, (timestamp, None, "idle".into()));
        set_archived_inner(&conn, "chat", None).unwrap();
        assert!(ensure_session_open_inner(&conn, "chat").is_ok());
        clear_session_inner(&mut conn, "chat", 40).unwrap();
        let cleared: (String, i64, bool) = conn
            .query_row(
                "SELECT title, updated_at, title_customized FROM agent_sessions WHERE id='chat'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(cleared, ("My title".into(), 40, true));
        conn.execute(
            "UPDATE agent_sessions SET title_customized = 0 WHERE id='chat'",
            [],
        )
        .unwrap();
        clear_session_inner(&mut conn, "chat", 50).unwrap();
        assert_eq!(
            conn.query_row(
                "SELECT title FROM agent_sessions WHERE id='chat'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            ""
        );
    }

    #[test]
    fn purge_respects_retention_pins_and_cascades_conversation_data() {
        let connection = rusqlite::Connection::open_in_memory().unwrap();
        connection
            .execute_batch("PRAGMA foreign_keys = ON;")
            .unwrap();
        let db = AgentDb(std::sync::Arc::new(std::sync::Mutex::new(connection)));
        crate::db::initialize_agent_db(&db).unwrap();
        let mut conn = db.0.lock().unwrap();
        conn.execute_batch(
            "INSERT INTO agent_sessions (id,title,created_at,updated_at,pinned_at,archived_at) VALUES
                 ('expired','',1,2,NULL,1), ('pinned','',1,2,1,1),
                 ('active','',1,2,NULL,NULL), ('newer','',1,2,NULL,86400001);
             INSERT INTO agent_messages VALUES ('msg','expired','assistant','',1);
             INSERT INTO agent_tool_calls (id,message_id,session_id,tool_name,arguments,created_at)
                 VALUES ('call','msg','expired','query','{}',1);
             INSERT INTO tool_result_store VALUES ('result','call','{}',1);
             INSERT INTO confirmation_rules VALUES ('rule','expired','query','allow',1);",
        ).unwrap();
        assert!(purge_archived_inner(&mut conn, 0, 172_800_001)
            .unwrap()
            .is_empty());
        assert_eq!(
            purge_archived_inner(&mut conn, 1, 86_400_001).unwrap(),
            vec!["expired"]
        );
        for table in [
            "agent_messages",
            "agent_tool_calls",
            "tool_result_store",
            "confirmation_rules",
        ] {
            let remaining: i64 = conn
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(remaining, 0, "{table}");
        }
        let remaining: i64 = conn
            .query_row("SELECT count(*) FROM agent_sessions", [], |row| row.get(0))
            .unwrap();
        assert_eq!(remaining, 3);
    }

    #[test]
    fn history_restores_outcomes_results_and_denial_context_without_promoting_pending_calls() {
        let db = AgentDb(Arc::new(Mutex::new(
            rusqlite::Connection::open_in_memory().unwrap(),
        )));
        data_studio_agent::storage::db::migrate(&db).unwrap();
        let conn = db.0.lock().unwrap();
        conn.execute("INSERT INTO agent_sessions (id,title,created_at,updated_at) VALUES ('chat','Chat',0,0)", []).unwrap();
        conn.execute("INSERT INTO agent_messages (id,session_id,role,content,created_at) VALUES ('assistant','chat','assistant',?1,0)", [json!({"content":"","tool_calls":[]}).to_string()]).unwrap();
        let denied = crate::ai_permissions::AccessDenial::permission(
            crate::ai_permissions::Permission::Manage,
            "db",
            "connection",
        );
        let outcomes = [
            ("completed", "completed", "Created example".to_owned()),
            ("failed", "failed", "Database execution failed".to_owned()),
            ("blocked", "denied", denied.encode()),
            (
                "rejected",
                "denied",
                "Tool call 'ddl' was denied by the user. Try an alternative approach.".to_owned(),
            ),
        ];
        for (id, status, result) in outcomes {
            conn.execute("INSERT INTO agent_tool_calls (id,message_id,session_id,tool_name,arguments,status,created_at) VALUES (?1,'assistant','chat','ddl','{}',?2,0)", rusqlite::params![id,status]).unwrap();
            conn.execute("INSERT INTO agent_messages (id,session_id,role,content,created_at) VALUES (?1,'chat','tool',?2,0)", rusqlite::params![format!("result-{id}"), json!({"tool_call_id":id,"content":result}).to_string()]).unwrap();
        }
        conn.execute("INSERT INTO agent_tool_calls (id,message_id,session_id,tool_name,arguments,status,created_at) VALUES ('unfinished','assistant','chat','ddl','{}','approved',0)", []).unwrap();
        conn.execute("INSERT INTO tool_result_store (id,tool_call_id,full_result,created_at) VALUES ('full','completed','Full example',1)", []).unwrap();
        let messages = load_session_history(&conn, "chat").unwrap();
        let calls = &messages[0].tool_calls;
        assert_eq!(calls.len(), 5);
        assert_eq!(calls[0].status, "completed");
        assert_eq!(calls[0].result.as_deref(), Some("Full example"));
        assert_eq!(calls[1].status, "failed");
        assert_eq!(calls[2].status, "denied");
        assert_eq!(calls[2].denial.as_ref().unwrap()["source"], "connection");
        assert_eq!(calls[2].denial.as_ref().unwrap()["action"], "manage");
        assert_eq!(calls[2].result.as_deref(), Some(denied.message.as_str()));
        assert_eq!(calls[3].denial.as_ref().unwrap()["kind"], "user");
        assert_eq!(calls[4].status, "approved");
        assert!(calls[4].result.is_none());
        assert_eq!(messages[1].id, "result-completed");
    }
}
