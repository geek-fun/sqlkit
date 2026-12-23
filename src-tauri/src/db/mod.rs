use std::path::Path;
use std::sync::{Arc, Mutex};

pub struct AgentDb(pub Arc<Mutex<rusqlite::Connection>>);

impl Clone for AgentDb {
    fn clone(&self) -> Self {
        AgentDb(Arc::clone(&self.0))
    }
}

pub fn open(path: &Path) -> Result<AgentDb, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create db dir: {}", e))?;
    }
    let conn =
        rusqlite::Connection::open(path).map_err(|e| format!("Failed to open database: {}", e))?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|e| format!("Failed to set pragma: {}", e))?;
    Ok(AgentDb(Arc::new(Mutex::new(conn))))
}

pub fn migrate(db: &AgentDb) -> Result<(), String> {
    let conn =
        db.0.lock()
            .map_err(|e| format!("Failed to lock db: {}", e))?;

    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS agent_sessions (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'idle',
            sources TEXT NOT NULL DEFAULT '[]',
            permissions_mode TEXT NOT NULL DEFAULT 'Ask',
            model_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS agent_messages (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS agent_tool_calls (
            id TEXT PRIMARY KEY,
            message_id TEXT NOT NULL,
            session_id TEXT NOT NULL,
            tool_name TEXT NOT NULL,
            arguments TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at INTEGER NOT NULL,
            FOREIGN KEY (message_id) REFERENCES agent_messages(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS tool_result_store (
            id TEXT PRIMARY KEY,
            tool_call_id TEXT NOT NULL,
            full_result TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (tool_call_id) REFERENCES agent_tool_calls(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_agent_tool_calls_session ON agent_tool_calls(session_id);
        CREATE INDEX IF NOT EXISTS idx_tool_result_store_call ON tool_result_store(tool_call_id);
        CREATE TABLE IF NOT EXISTS confirmation_rules (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            tool_name TEXT NOT NULL,
            action TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE,
            UNIQUE(session_id, tool_name)
        );
        CREATE TABLE IF NOT EXISTS attached_sources (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            alias TEXT,
            name TEXT,
            database_type TEXT,
            file_type TEXT,
            file_path TEXT,
            connection_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS query_history (
            id TEXT PRIMARY KEY,
            timestamp INTEGER NOT NULL,
            database_type TEXT,
            sql TEXT,
            connection_name TEXT NOT NULL,
            connection_id TEXT NOT NULL,
            duration_ms INTEGER,
            row_count INTEGER,
            starred INTEGER NOT NULL DEFAULT 0
        );
        "#,
    )
    .map_err(|e| format!("Failed to create agent tables: {}", e))?;

    Ok(())
}

/// The shared runtime owns the agent schema and its SQLite user_version.
pub(crate) fn initialize_agent_db(
    db: &data_studio_agent::storage::db::AgentDb,
) -> Result<(), String> {
    data_studio_agent::storage::db::migrate(db)?;
    let conn = db.0.lock().map_err(|error| error.to_string())?;
    // Status changes during recovery must not reorder the conversation list.
    conn.execute_batch(
        "CREATE TRIGGER IF NOT EXISTS preserve_agent_session_activity
           AFTER UPDATE OF status ON agent_sessions
           WHEN NEW.updated_at IS NOT OLD.updated_at
           BEGIN
             UPDATE agent_sessions SET updated_at = OLD.updated_at WHERE id = NEW.id;
           END;",
    )
    .map_err(|error| error.to_string())?;
    data_studio_agent::storage::db::recover_stuck_sessions(&conn)?;
    // Normalize legacy local decisions. Unknown values must never grant permission.
    conn.execute(
        "UPDATE confirmation_rules
         SET action = CASE WHEN action = 'allow_always' THEN 'allow' ELSE 'deny' END
         WHERE action NOT IN ('allow','deny')",
        [],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}
