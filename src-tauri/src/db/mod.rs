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

pub(crate) fn migrate_conversations(
    db: &data_studio_agent::storage::db::AgentDb,
) -> Result<(), String> {
    let mut conn = db.0.lock().map_err(|error| error.to_string())?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let version: i64 = tx
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    // The pinned shared agent release migrates through v1.
    if version < 2 {
        for (name, statement) in [
            (
                "pinned_at",
                "ALTER TABLE agent_sessions ADD COLUMN pinned_at INTEGER",
            ),
            (
                "archived_at",
                "ALTER TABLE agent_sessions ADD COLUMN archived_at INTEGER",
            ),
            (
                "title_customized",
                "ALTER TABLE agent_sessions ADD COLUMN title_customized INTEGER NOT NULL DEFAULT 0",
            ),
        ] {
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('agent_sessions') WHERE name = ?1)",
                [name],
                |row| row.get(0),
            ).map_err(|error| error.to_string())?;
            if !exists {
                tx.execute(statement, [])
                    .map_err(|error| error.to_string())?;
            }
        }
        tx.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_agent_sessions_pinned
                ON agent_sessions(pinned_at) WHERE pinned_at IS NOT NULL;
             CREATE INDEX IF NOT EXISTS idx_agent_sessions_archived
                ON agent_sessions(archived_at) WHERE archived_at IS NOT NULL;
             PRAGMA user_version = 2;",
        )
        .map_err(|error| error.to_string())?;
    }

    // Shared agent v0.2.2 writes status and updated_at together. Message writes
    // update updated_at separately, so only status writes need to be corrected.
    tx.execute_batch(
        "CREATE TRIGGER IF NOT EXISTS preserve_agent_session_activity
           AFTER UPDATE OF status ON agent_sessions
           WHEN NEW.updated_at IS NOT OLD.updated_at
           BEGIN
             UPDATE agent_sessions SET updated_at = OLD.updated_at WHERE id = NEW.id;
           END;",
    )
    .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())
}
