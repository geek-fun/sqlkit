//! Application state management.
//!
//! This module provides the application-wide state that is shared across all Tauri commands.
//! The state includes connection managers for each database type and application configuration.

use crate::connection::handle::ConnectionHandle;
use crate::database::config::{ConnectionConfig, OracleConnectionOptions};
use crate::database::DbError;
use crate::ssh::config::TransportLayerConfig;
use crate::ssh::TunnelManager;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};
use uuid::Uuid;

use crate::database::rqlite::RqliteAdapter;
use crate::database::turso::TursoAdapter;
/// Core adapter types used in dispatch logic.
use crate::database::{
    clickhouse::ClickHouseAdapter, http_sql::HttpSqlAdapter, jdbc_bridge::JdbcBridgeAdapter,
    mysql::MySQLAdapter, postgres::PostgresAdapter, sqlite::SQLiteAdapter,
    sqlserver::SqlServerAdapter,
};

/// Server configuration with connection details.
///
/// # Security Warning
///
/// This struct includes a `password` field that is serialized to JSON when
/// saved via `AppConfig`. While `skip_serializing_if` prevents `None` values
/// from being serialized, actual passwords will be stored in plaintext in the
/// configuration file.
///
/// **Recommendations for production use:**
/// - Encrypt passwords before storage using a secure encryption method
/// - Use a system credential manager (e.g., Windows Credential Manager, macOS Keychain)
/// - Implement a master password or key derivation function
/// - Document that `save_config()` will persist sensitive credentials
///
/// For now, this is a basic implementation suitable for development and testing.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    /// Unique identifier for the server configuration.
    pub id: String,
    /// Human-readable name for the server.
    pub name: String,
    /// Database type (PostgreSQL, MySQL, SQLite, SQLServer).
    pub db_type: String,
    /// Hostname or IP address.
    pub host: String,
    /// Port number.
    pub port: u16,
    /// Username for authentication.
    pub username: String,
    /// Password for authentication (optional).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    /// SSH tunnel configuration as authored by the frontend (opaque to the
    /// backend — persisted verbatim so the edit round-trip never loses
    /// profile hops or options).
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "sshTunnel")]
    pub ssh_tunnel: Option<serde_json::Value>,
    /// Default database to connect to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub database: Option<String>,
    /// SSL mode configuration.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssl_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssl_ca_cert: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssl_client_cert: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssl_client_key: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "std::ops::Not::not",
        deserialize_with = "deserialize_bool_or_null"
    )]
    pub trust_server_certificate: bool,
    /// Additional metadata.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metadata: Option<HashMap<String, String>>,
    /// Oracle-specific connection options.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub oracle_options: Option<OracleConnectionOptions>,
    /// Connection timeout in seconds (default: 10).
    #[serde(default = "default_timeout_10")]
    pub connect_timeout_secs: u64,
    /// Query timeout in seconds (default: 30).
    #[serde(default = "default_timeout_30")]
    pub query_timeout_secs: u64,
    /// Transport layer configuration (SSH tunnels).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport_layers: Option<Vec<TransportLayerConfig>>,
    /// Open the local database file read-only (DuckDB currently).
    ///
    /// Read-only is the only way for several processes to share a DuckDB file,
    /// because a read-write instance holds an exclusive file lock.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub read_only: bool,
    /// Optional context for AI agents using this connection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
}

fn default_timeout_10() -> u64 {
    10
}
fn default_timeout_30() -> u64 {
    30
}

fn deserialize_bool_or_null<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<bool>::deserialize(deserializer).map(|v| v.unwrap_or(false))
}

impl ServerConfig {
    /// Create a new server configuration.
    pub fn new(name: String, db_type: String, host: String, port: u16, username: String) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            name,
            db_type,
            host,
            ssh_tunnel: None,
            port,
            username,
            password: None,
            database: None,
            ssl_mode: None,
            ssl_ca_cert: None,
            ssl_client_cert: None,
            ssl_client_key: None,
            trust_server_certificate: false,
            metadata: None,
            oracle_options: None,
            connect_timeout_secs: default_timeout_10(),
            query_timeout_secs: default_timeout_30(),
            transport_layers: None,
            read_only: false,
            prompt: None,
        }
    }

    /// Parse database type string to DatabaseType enum.
    pub fn parse_db_type(&self) -> Result<crate::database::DatabaseType, String> {
        use crate::database::DatabaseType;
        match self.db_type.to_lowercase().as_str() {
            "postgresql" | "postgres" => Ok(DatabaseType::PostgreSQL),
            "mysql" => Ok(DatabaseType::MySQL),
            "sqlserver" | "mssql" => Ok(DatabaseType::SqlServer),
            "sqlite" => Ok(DatabaseType::SQLite),
            "sqlcipher" => Ok(DatabaseType::SQLCipher),
            "duckdb" | "duck" => Ok(DatabaseType::DuckDb),
            "clickhouse" => Ok(DatabaseType::ClickHouse),
            "firebird" => Ok(DatabaseType::Firebird),
            "oracle" => Ok(DatabaseType::Oracle),
            "db2" => Ok(DatabaseType::DB2),
            "h2" => Ok(DatabaseType::H2),
            "snowflake" => Ok(DatabaseType::Snowflake),
            "tdengine" | "td" => Ok(DatabaseType::TDengine),
            "dameng" | "dm" | "dm8" | "dm8_oracle" => Ok(DatabaseType::Dameng),
            "trino" => Ok(DatabaseType::Trino),
            "presto" => Ok(DatabaseType::Presto),
            "rqlite" => Ok(DatabaseType::RQLite),
            "turso" | "libsql" => Ok(DatabaseType::Turso),
            "cockroachdb" => Ok(DatabaseType::CockroachDB),
            "redshift" => Ok(DatabaseType::Redshift),
            "mariadb" => Ok(DatabaseType::MariaDB),
            "tidb" => Ok(DatabaseType::TiDB),
            "oceanbase" => Ok(DatabaseType::OceanBase),
            "oceanbase-oracle" | "oceanbase_oracle" => Ok(DatabaseType::OceanbaseOracle),
            "tdsql" => Ok(DatabaseType::TDSQL),
            "polardb" => Ok(DatabaseType::PolarDB),
            "kingbasees" | "kingbase" => Ok(DatabaseType::KingbaseES),
            "gaussdb" => Ok(DatabaseType::GaussDB),
            "highgo" => Ok(DatabaseType::HighGo),
            "uxdb" => Ok(DatabaseType::UXDB),
            "opengauss" => Ok(DatabaseType::OpenGauss),
            "gbase8c" => Ok(DatabaseType::GBase8c),
            "xugudb" | "xugu" => Ok(DatabaseType::XuguDB),
            "gbase8a" => Ok(DatabaseType::GBase8a),
            "doris" => Ok(DatabaseType::Doris),
            "selectdb" => Ok(DatabaseType::SelectDB),
            "starrocks" => Ok(DatabaseType::StarRocks),
            "databend" => Ok(DatabaseType::Databend),
            "goldendb" => Ok(DatabaseType::GoldenDB),
            "manticore" | "manticore_search" => Ok(DatabaseType::ManticoreSearch),
            "questdb" => Ok(DatabaseType::QuestDB),
            "vastbase" => Ok(DatabaseType::Vastbase),
            "yashandb" => Ok(DatabaseType::YashanDB),
            "greenplum" | "cloudberry" | "greengage" => Ok(DatabaseType::Greenplum),
            "edb" | "enterprisedb" => Ok(DatabaseType::EnterpriseDB),
            "cratedb" | "crate" => Ok(DatabaseType::CrateDB),
            "materialize" => Ok(DatabaseType::Materialize),
            "alloydb" | "google_alloydb" => Ok(DatabaseType::AlloyDB),
            "cloudsqlpg" | "cloud_sql_pg" => Ok(DatabaseType::CloudSQLPG),
            "fujitsupg" | "fujitsu_pg" => Ok(DatabaseType::FujitsuPG),
            "singlestore" | "memsql" | "single_store" => Ok(DatabaseType::SingleStoreMemSQL),
            "cloudsqlmysql" | "cloud_sql_mysql" => Ok(DatabaseType::CloudSQLMySQL),
            "derby" => Ok(DatabaseType::Derby),
            "hive" => Ok(DatabaseType::Hive),
            "databricks" => Ok(DatabaseType::Databricks),
            "hana" => Ok(DatabaseType::Hana),
            "teradata" => Ok(DatabaseType::Teradata),
            "vertica" => Ok(DatabaseType::Vertica),
            "exasol" => Ok(DatabaseType::Exasol),
            "bigquery" => Ok(DatabaseType::BigQuery),
            "informix" => Ok(DatabaseType::Informix),
            "kylin" => Ok(DatabaseType::Kylin),
            "cassandra" => Ok(DatabaseType::Cassandra),
            "scylladb" => Ok(DatabaseType::ScyllaDB),
            "iris" => Ok(DatabaseType::Iris),
            "access" => Ok(DatabaseType::Access),
            _ => Err(format!("Unsupported database type: {}", self.db_type)),
        }
    }

    /// Convert to ConnectionConfig for database operations.
    pub fn to_connection_config(&self) -> Result<ConnectionConfig, String> {
        let db_type = self.parse_db_type()?;

        let mut config = ConnectionConfig::new(db_type, &self.host, self.port, &self.username)
            .with_connect_timeout(self.connect_timeout_secs)
            .with_query_timeout(self.query_timeout_secs);

        if let Some(ref password) = self.password {
            config = config.with_password(password);
        }

        let db_lower = self.db_type.to_lowercase();
        // SQLite, SQLCipher, and DuckDB are file-based: the UI keeps the path in
        // `host`, while the adapters and the JDBC URL builder read `database`.
        if db_lower == "sqlite" || db_lower == "sqlcipher" {
            config = config.with_database(crate::database::config::expand_tilde(&self.host));
        } else if db_lower == "duckdb" || db_lower == "duck" {
            let database =
                crate::database::config::duckdb_database_value(&self.host, self.read_only)
                    .map_err(|e| format!("Invalid DuckDB database path: {}", e))?;
            config = config.with_database(database);
        } else if db_type.is_cql() {
            config = config.with_database(
                self.database
                    .as_deref()
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or("system"),
            );
        } else if let Some(ref database) = self.database {
            config = config.with_database(database);
        }

        if let Some(ref ssl_mode) = self.ssl_mode {
            let ssl = match ssl_mode.to_lowercase().as_str() {
                "disable" => crate::database::SslMode::Disable,
                "prefer" => crate::database::SslMode::Prefer,
                "require" => crate::database::SslMode::Require,
                "verify-ca" | "verify_ca" => crate::database::SslMode::VerifyCA,
                "verify-full" | "verify_full" => crate::database::SslMode::VerifyFull,
                _ => crate::database::SslMode::Prefer,
            };
            config = config.with_ssl_mode(ssl);
        } else {
            config = config.with_ssl_mode(crate::database::SslMode::Disable);
        }

        config = config
            .with_ssl_ca_cert(self.ssl_ca_cert.clone())
            .with_ssl_client_cert(self.ssl_client_cert.clone())
            .with_ssl_client_key(self.ssl_client_key.clone())
            .with_trust_server_certificate(self.trust_server_certificate);

        if let Some(layers) = &self.transport_layers {
            config = config.with_transport_layers(layers.clone());
        }

        if let Some(ref oracle_opts) = self.oracle_options {
            if db_type == crate::database::DatabaseType::Oracle
                || db_type == crate::database::DatabaseType::OceanbaseOracle
            {
                config = config.with_oracle_options(oracle_opts.clone());
            }
        }

        Ok(config)
    }

    /// Resolve saved SSH routing strictly for session recovery: fail with an
    /// entitlement error instead of silently downgrading an SSH-backed session
    /// to a direct connection.
    pub(crate) fn to_routed_connection_config(&self) -> Result<ConnectionConfig, String> {
        self.resolve_routed_connection_config(false)
    }

    /// Resolve saved SSH routing for explicit connect/test attempts, allowing
    /// direct fallback when the local entitlement does not include SSH tunnels.
    pub(crate) fn to_routed_connection_config_or_direct(&self) -> Result<ConnectionConfig, String> {
        self.resolve_routed_connection_config(true)
    }

    fn resolve_routed_connection_config(
        &self,
        allow_direct_fallback: bool,
    ) -> Result<ConnectionConfig, String> {
        let mut config = self.to_connection_config()?;
        if crate::commands::helpers::is_file_based_db(&config.db_type) {
            config.transport_layers.clear();
            return Ok(config);
        }
        let decoded_route = self
            .ssh_tunnel
            .as_ref()
            .map(|raw| crate::ssh::SshConnectionConfig::decode(raw.clone()))
            .transpose()?;
        let route_requests_ssh = decoded_route
            .as_ref()
            .is_some_and(crate::ssh::SshConnectionConfig::has_ssh_hops);
        let layers_request_ssh = config
            .transport_layers
            .iter()
            .any(TransportLayerConfig::enabled);

        match crate::entitlement::gate_ssh_tunnel() {
            Ok(()) => {
                if let (Some(route), Some(app)) = (decoded_route, crate::APP_HANDLE.get()) {
                    let layers = crate::ssh::transport::saved_layers(app, route)?;
                    config = config.with_transport_layers(layers);
                }
            }
            Err(err) => {
                if allow_direct_fallback {
                    config.transport_layers.clear();
                } else if route_requests_ssh || layers_request_ssh {
                    return Err(err);
                }
            }
        }
        Ok(config)
    }
}

/// Active database connection wrapper used by the application state.
/// DuckDB, Firebird, and Oracle now use the JdbcBridge variant.
#[derive(Clone)]
pub enum ActiveConnection {
    Postgres(Arc<Mutex<PostgresAdapter>>),
    MySQL(Arc<Mutex<MySQLAdapter>>),
    SQLite(Arc<Mutex<SQLiteAdapter>>),
    SQLServer(Arc<Mutex<SqlServerAdapter>>),
    ClickHouse(Arc<Mutex<ClickHouseAdapter>>),
    JdbcBridge(Arc<Mutex<JdbcBridgeAdapter>>),
    HttpSql(Arc<Mutex<HttpSqlAdapter>>),
    Rqlite(Arc<Mutex<RqliteAdapter>>),
    Turso(Arc<Mutex<TursoAdapter>>),
}

impl ActiveConnection {
    pub(crate) fn same_session(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Postgres(a), Self::Postgres(b)) => Arc::ptr_eq(a, b),
            (Self::MySQL(a), Self::MySQL(b)) => Arc::ptr_eq(a, b),
            (Self::SQLite(a), Self::SQLite(b)) => Arc::ptr_eq(a, b),
            (Self::SQLServer(a), Self::SQLServer(b)) => Arc::ptr_eq(a, b),
            (Self::ClickHouse(a), Self::ClickHouse(b)) => Arc::ptr_eq(a, b),
            (Self::JdbcBridge(a), Self::JdbcBridge(b)) => Arc::ptr_eq(a, b),
            (Self::HttpSql(a), Self::HttpSql(b)) => Arc::ptr_eq(a, b),
            (Self::Rqlite(a), Self::Rqlite(b)) => Arc::ptr_eq(a, b),
            (Self::Turso(a), Self::Turso(b)) => Arc::ptr_eq(a, b),
            _ => false,
        }
    }
}

/// Application configuration.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    /// Application settings.
    pub settings: HashMap<String, String>,
}

/// Application state shared across all Tauri commands.
pub struct AppState {
    /// Active database connections indexed by connection ID.
    pub connections: Arc<RwLock<HashMap<String, ActiveConnection>>>,
    /// Server configs for active connections, kept so a lost/evicted session can
    /// be transparently recreated on the next user action.
    pub configs: Arc<RwLock<HashMap<String, ServerConfig>>>,
    /// LRU cache for cross-database connection handles.
    pub cache: crate::connection::cache::ConnectionCache,
    /// SSH tunnel lifecycle manager.
    pub tunnels: TunnelManager,
}

impl AppState {
    /// Create a new application state.
    pub fn new() -> Self {
        Self {
            connections: Arc::new(RwLock::new(HashMap::new())),
            configs: Arc::new(RwLock::new(HashMap::new())),
            cache: crate::connection::cache::ConnectionCache::default(),
            tunnels: TunnelManager::new(),
        }
    }

    /// Validate a session before user operations, coalescing checks within one second.
    /// Failed probes are safe to retry because the user's operation has not started.
    pub async fn ensure_connection(&self, connection_id: &str) -> Result<ActiveConnection, String> {
        let gate = self.cache.reconnect_gate(connection_id).await;
        let _guard = gate.lock().await;
        if let Some(guardian) = crate::GUARDIAN.get() {
            guardian.touch(connection_id).await;
        }
        let connection = self.connect_missing(connection_id).await?;
        let known_dead = if let Some(guardian) = crate::GUARDIAN.get() {
            matches!(
                guardian.get_state(connection_id).await,
                crate::connection::guardian::HealthState::Dead
                    | crate::connection::guardian::HealthState::Reconnecting
            )
        } else {
            false
        };
        if !known_dead
            && self
                .cache
                .recently_validated(connection_id, &connection)
                .await
        {
            return Ok(connection);
        }
        match connection.check_connection().await {
            Ok(status) if status.is_connected => {
                self.cache.mark_validated(connection_id, &connection).await;
                if let Some(guardian) = crate::GUARDIAN.get() {
                    guardian.mark_healthy(connection_id, None).await;
                }
                Ok(connection)
            }
            Err(DbError::QueryExecution(_) | DbError::InvalidQuery(_)) => {
                // A SQL error proves the server answered; permit ROLLBACK and other recovery SQL.
                self.cache.mark_validated(connection_id, &connection).await;
                if let Some(guardian) = crate::GUARDIAN.get() {
                    guardian.mark_healthy(connection_id, None).await;
                }
                Ok(connection)
            }
            Err(error)
                if !error.is_connection_failure() && !matches!(error, DbError::Timeout(_)) =>
            {
                Err(error.to_string())
            }
            _ => self.replace_connection(connection_id, &connection).await,
        }
    }

    pub(crate) async fn reconnect_connection(
        &self,
        connection_id: &str,
        failed: &ActiveConnection,
    ) -> Result<ActiveConnection, String> {
        let gate = self.cache.reconnect_gate(connection_id).await;
        let _guard = gate.lock().await;
        self.replace_connection(connection_id, failed).await
    }

    async fn replace_connection(
        &self,
        connection_id: &str,
        failed: &ActiveConnection,
    ) -> Result<ActiveConnection, String> {
        let current = self.connections.read().await.get(connection_id).cloned();
        if let Some(current) = current {
            if !current.same_session(failed) {
                return Ok(current);
            }
            self.connections.write().await.remove(connection_id);
            self.cache.remove_all(connection_id).await;
            let cleanup_timeout = self
                .configs
                .read()
                .await
                .get(connection_id)
                .map(|config| config.connect_timeout_secs)
                .unwrap_or(10);
            let _ = tokio::time::timeout(
                std::time::Duration::from_secs(cleanup_timeout),
                current.disconnect(),
            )
            .await;
        }
        if !self.configs.read().await.contains_key(connection_id) {
            return Err(format!(
                "No active connection found for server '{}'",
                connection_id
            ));
        }
        if let Some(guardian) = crate::GUARDIAN.get() {
            guardian.mark_reconnecting(connection_id).await;
        }
        let result = self.connect_missing(connection_id).await;
        if let (Err(error), Some(guardian)) = (&result, crate::GUARDIAN.get()) {
            guardian.mark_dead(connection_id, error).await;
        }
        result
    }

    async fn connect_missing(&self, connection_id: &str) -> Result<ActiveConnection, String> {
        if let Some(conn) = self.connections.read().await.get(connection_id) {
            return Ok(conn.clone());
        }
        let config = self
            .configs
            .read()
            .await
            .get(connection_id)
            .cloned()
            .ok_or_else(|| format!("No active connection found for server '{}'", connection_id))?;

        let mut conn_config = config.to_routed_connection_config()?;
        let (host, port) = crate::commands::helpers::connection_host_port(
            connection_id,
            &conn_config,
            &self.tunnels,
        )
        .await?;
        conn_config.host = host;
        conn_config.port = port;

        let timeout_secs = conn_config.connect_timeout_secs;
        let connection =
            crate::commands::helpers::create_and_connect_adapter(&config.db_type, conn_config)
                .await?;

        match connection.check_connection().await {
            Ok(status) if status.is_connected => {}
            failed => {
                let _ = tokio::time::timeout(
                    std::time::Duration::from_secs(timeout_secs),
                    connection.disconnect(),
                )
                .await;
                return Err(match failed {
                    Err(error) => error.to_string(),
                    Ok(_) => "Connection check reported a disconnected session".to_string(),
                });
            }
        }
        self.cache.remove_all(connection_id).await;
        self.cache.mark_validated(connection_id, &connection).await;
        self.connections
            .write()
            .await
            .insert(connection_id.to_string(), connection.clone());

        // Notify the guardian so the frontend state flips back to CONNECTED.
        if let Some(guardian) = crate::GUARDIAN.get() {
            guardian.mark_healthy(connection_id, None).await;
        }

        Ok(connection)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file_config(db_type: &str, host: &str, read_only: bool) -> ServerConfig {
        let mut config = ServerConfig::new(
            "local".to_string(),
            db_type.to_string(),
            host.to_string(),
            0,
            String::new(),
        );
        config.read_only = read_only;
        config
    }

    #[test]
    fn server_config_prompt_survives_store_serialization_round_trip() {
        let mut config = ServerConfig::new(
            "analytics".into(),
            "PostgreSQL".into(),
            "localhost".into(),
            5432,
            "user".into(),
        );
        config.prompt = Some("Revenue values are stored in cents.".into());

        let stored = serde_json::to_value(&config).unwrap();
        let reopened: ServerConfig = serde_json::from_value(stored).unwrap();

        assert_eq!(
            reopened.prompt.as_deref(),
            Some("Revenue values are stored in cents.")
        );
    }

    #[test]
    fn server_config_without_prompt_remains_compatible() {
        let config = ServerConfig::new(
            "analytics".into(),
            "PostgreSQL".into(),
            "localhost".into(),
            5432,
            "user".into(),
        );

        let mut stored = serde_json::to_value(config).unwrap();
        stored.as_object_mut().unwrap().remove("prompt");
        let reopened: ServerConfig = serde_json::from_value(stored).unwrap();

        assert!(reopened.prompt.is_none());
    }

    #[test]
    fn cql_split_keeps_the_local_datacenter_on_a_keyspace_switch() {
        for db_type in ["cassandra", "scylladb"] {
            let mut server = ServerConfig::new(
                "CQL".into(),
                db_type.into(),
                "127.0.0.1".into(),
                9042,
                "".into(),
            );
            server.database = Some("system?localdatacenter=dc%2Bwest".into());
            let mut config = server.to_connection_config().unwrap();
            assert_eq!(config.cql_keyspace(), "system");
            assert_eq!(config.cql_datacenter(), "dc+west");

            config.database = Some("events".into());
            assert_eq!(config.cql_keyspace(), "events");
            assert_eq!(config.cql_datacenter(), "dc+west");
        }
    }

    #[test]
    fn duckdb_maps_the_file_path_into_the_database_field() {
        let config = file_config("duckdb", "/tmp/analytics.duckdb", false)
            .to_connection_config()
            .expect("config");
        assert_eq!(config.database.as_deref(), Some("/tmp/analytics.duckdb"));
    }

    #[test]
    fn duckdb_read_only_appends_access_mode_to_the_jdbc_database() {
        let config = file_config("duckdb", "/tmp/analytics.duckdb", true)
            .to_connection_config()
            .expect("config");
        assert_eq!(
            config.database.as_deref(),
            Some("/tmp/analytics.duckdb;access_mode=READ_ONLY")
        );
    }

    #[test]
    fn duckdb_named_memory_instance_is_preserved() {
        let config = file_config("duckdb", "memory:sqlkit_shared", false)
            .to_connection_config()
            .expect("config");
        assert_eq!(config.database.as_deref(), Some("memory:sqlkit_shared"));
    }

    #[test]
    fn sqlite_keeps_memory_sentinel_and_never_gets_duckdb_options() {
        let config = file_config("sqlite", ":memory:", true)
            .to_connection_config()
            .expect("config");
        assert_eq!(config.database.as_deref(), Some(":memory:"));
    }

    #[test]
    fn oracle_and_oceanbase_oracle_preserve_oracle_options() {
        let sample_opts = OracleConnectionOptions {
            connection_method: "tns".into(),
            sid_or_service: Some("ORCLPDB1".into()),
            role: Some("SYSDBA".into()),
            tns_admin_dir: Some("/opt/oracle/wallet".into()),
            tns_alias: Some("prod_high".into()),
            wallet_password: Some("wallet-secret".into()),
            service_level: Some("high".into()),
        };

        for db_type in ["oracle", "oceanbase_oracle", "oceanbase-oracle"] {
            let mut server = ServerConfig::new(
                "Oracle".into(),
                db_type.into(),
                "db.internal".into(),
                1521,
                "system".into(),
            );
            server.oracle_options = Some(sample_opts.clone());

            let config = server.to_connection_config().expect("oracle config");
            let opts = config.oracle_options.expect("oracle_options preserved");
            assert_eq!(opts.connection_method, "tns");
            assert_eq!(opts.sid_or_service.as_deref(), Some("ORCLPDB1"));
            assert_eq!(opts.role.as_deref(), Some("SYSDBA"));
            assert_eq!(opts.tns_admin_dir.as_deref(), Some("/opt/oracle/wallet"));
            assert_eq!(opts.tns_alias.as_deref(), Some("prod_high"));
            assert_eq!(opts.wallet_password.as_deref(), Some("wallet-secret"));
            assert_eq!(opts.service_level.as_deref(), Some("high"));
        }

        let mut pg = ServerConfig::new(
            "Postgres".into(),
            "postgresql".into(),
            "db.internal".into(),
            5432,
            "postgres".into(),
        );
        pg.oracle_options = Some(sample_opts);
        assert!(pg.to_connection_config().unwrap().oracle_options.is_none());
    }

    #[test]
    fn routed_config_fails_recovery_without_entitlement_but_allows_direct_fallback() {
        let mut with_profile = ServerConfig::new(
            "PG".into(),
            "postgresql".into(),
            "db.internal".into(),
            5432,
            "postgres".into(),
        );
        with_profile.ssh_tunnel = Some(serde_json::json!({
            "enabled": true,
            "profileIds": ["bastion-1"],
        }));
        let err = with_profile
            .to_routed_connection_config()
            .expect_err("recovery must fail without entitlement");
        assert!(err.contains(crate::entitlement::ENTITLEMENT_ERROR_TYPE));
        let explicit = with_profile
            .to_routed_connection_config_or_direct()
            .expect("explicit connect falls back to direct");
        assert!(explicit.transport_layers.is_empty());

        let mut with_inline = ServerConfig::new(
            "PG".into(),
            "postgresql".into(),
            "db.internal".into(),
            5432,
            "postgres".into(),
        );
        with_inline.ssh_tunnel = Some(serde_json::json!({
            "enabled": true,
            "host": "bastion.internal",
            "port": 22,
            "username": "ops",
        }));
        assert!(with_inline
            .to_routed_connection_config()
            .unwrap_err()
            .contains(crate::entitlement::ENTITLEMENT_ERROR_TYPE));

        let mut proxy_only = ServerConfig::new(
            "PG".into(),
            "postgresql".into(),
            "db.internal".into(),
            5432,
            "postgres".into(),
        );
        proxy_only.ssh_tunnel = Some(serde_json::json!({
            "enabled": true,
            "host": "",
            "profileIds": [],
            "useSystemProxy": true,
        }));
        assert!(proxy_only
            .to_routed_connection_config()
            .expect("proxy-only payload without SSH host does not require SSH tunnel")
            .transport_layers
            .is_empty());

        let mut sqlite = file_config("sqlite", ":memory:", false);
        sqlite.ssh_tunnel = Some(serde_json::json!({
            "enabled": true,
            "profileIds": ["bastion-1"],
        }));
        assert!(sqlite
            .to_routed_connection_config()
            .expect("file-based DB ignores SSH route")
            .transport_layers
            .is_empty());
    }

    #[tokio::test]
    async fn ensure_connection_does_not_bypass_ssh_route_when_unentitled() {
        use wiremock::matchers::any;
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        Mock::given(any())
            .respond_with(ResponseTemplate::new(200))
            .expect(0)
            .mount(&server)
            .await;

        let state = AppState::new();
        let mut config = ServerConfig::new(
            "Trino via SSH".into(),
            "Trino".into(),
            "127.0.0.1".into(),
            server.address().port(),
            "analyst".into(),
        );
        config.id = "ssh-session".into();
        config.ssl_mode = Some("disable".into());
        config.transport_layers = Some(vec![TransportLayerConfig::Ssh(
            serde_json::from_value(serde_json::json!({
                "enabled": true,
                "host": "bastion.example.test",
                "port": 22,
                "username": "ops",
            }))
            .unwrap(),
        )]);
        state
            .configs
            .write()
            .await
            .insert(config.id.clone(), config);

        let err = state
            .ensure_connection("ssh-session")
            .await
            .err()
            .expect("recovery must refuse direct fallback");
        assert!(err.contains(crate::entitlement::ENTITLEMENT_ERROR_TYPE));
    }
}
