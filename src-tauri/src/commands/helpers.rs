use crate::connection::handle::ConnectionHandle;
use crate::database::config::DatabaseType;
use crate::database::rqlite::RqliteAdapter;
use crate::database::strategy::{resolve_effective_type, ConnectionStrategy, CoreDatabaseType};
use crate::database::turso::TursoAdapter;
use crate::database::{
    clickhouse::ClickHouseAdapter, config::ConnectionConfig, http_sql::HttpSqlAdapter,
    jdbc_bridge::JdbcBridgeAdapter, ConnectionStatus, DatabaseAdapter,
};
use crate::database::{
    mysql::MySQLAdapter, postgres::PostgresAdapter, sqlite::SQLiteAdapter,
    sqlserver::SqlServerAdapter,
};
use crate::ssh::start_transport_layers;
use crate::ssh::TunnelManager;
use crate::state::ActiveConnection;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

/// Create and connect a database adapter based on database type string.
pub async fn create_and_connect_adapter(
    db_type: &str,
    conn_config: ConnectionConfig,
) -> Result<ActiveConnection, String> {
    // Normalize the db_type string to a DatabaseType enum
    let db_type_enum = db_type_to_enum(db_type)?;
    let strategy = resolve_effective_type(db_type_enum);

    // Dependency installation has its own download limits. Start the database
    // timeout only after setup so a first connection after an upgrade can finish.
    let prepared_jdbc = if matches!(strategy, ConnectionStrategy::JdbcBridge) {
        Some(
            JdbcBridgeAdapter::prepare(conn_config.db_type)
                .await
                .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };

    let timeout_secs = conn_config.connect_timeout_secs;
    tokio::time::timeout(Duration::from_secs(timeout_secs), async {
        match strategy {
            ConnectionStrategy::Native(core) => match core {
                CoreDatabaseType::PostgreSQL => {
                    let mut adapter = PostgresAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::Postgres(Arc::new(Mutex::new(adapter))))
                }
                CoreDatabaseType::MySQL => {
                    let mut adapter = MySQLAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::MySQL(Arc::new(Mutex::new(adapter))))
                }
                CoreDatabaseType::SqlServer => {
                    let mut adapter = SqlServerAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::SQLServer(Arc::new(Mutex::new(adapter))))
                }
                CoreDatabaseType::SQLite => {
                    let mut adapter = SQLiteAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::SQLite(Arc::new(Mutex::new(adapter))))
                }
                CoreDatabaseType::ClickHouse => {
                    let mut adapter = ClickHouseAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::ClickHouse(Arc::new(Mutex::new(adapter))))
                }
                _ => Err(format!("Native adapter not yet implemented for {:?}", core)),
            },
            ConnectionStrategy::JdbcBridge => {
                let mut adapter = JdbcBridgeAdapter::new(conn_config);
                let prepared = prepared_jdbc
                    .as_ref()
                    .expect("JDBC bridge preparation runs before connect_prepared");
                adapter
                    .connect_prepared(prepared)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(ActiveConnection::JdbcBridge(Arc::new(Mutex::new(adapter))))
            }
            ConnectionStrategy::Http => match db_type_enum {
                DatabaseType::RQLite => {
                    let mut adapter = RqliteAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::Rqlite(Arc::new(Mutex::new(adapter))))
                }
                DatabaseType::Turso => {
                    let mut adapter = TursoAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::Turso(Arc::new(Mutex::new(adapter))))
                }
                _ => {
                    let mut adapter = HttpSqlAdapter::new(conn_config);
                    adapter.connect().await.map_err(|e| e.to_string())?;
                    Ok(ActiveConnection::HttpSql(Arc::new(Mutex::new(adapter))))
                }
            },
        }
    })
    .await
    .map_err(|_| {
        let message = format!("Connection timed out after {} seconds", timeout_secs);
        if let Some(prepared) = &prepared_jdbc {
            prepared.finish_timeout(&message);
        }
        message
    })?
}

/// Test connection for a given database configuration.
pub async fn test_connection(
    db_type: &str,
    conn_config: ConnectionConfig,
) -> Result<ConnectionStatus, String> {
    let connection = create_and_connect_adapter(db_type, conn_config).await?;
    let status = connection
        .check_connection()
        .await
        .map_err(|e| e.to_string());
    // Release temporary JDBC pools explicitly so a test cannot keep a file locked.
    if matches!(connection, ActiveConnection::JdbcBridge(_)) {
        let _ = connection.disconnect().await;
    }
    status
}

/// Map a db_type string to a DatabaseType enum.
fn db_type_to_enum(db_type: &str) -> Result<crate::database::DatabaseType, String> {
    use crate::database::DatabaseType;
    match db_type.to_lowercase().as_str() {
        "postgresql" | "postgres" => Ok(DatabaseType::PostgreSQL),
        "mysql" => Ok(DatabaseType::MySQL),
        "sqlserver" | "mssql" => Ok(DatabaseType::SqlServer),
        "sqlite" => Ok(DatabaseType::SQLite),
        "sqlcipher" => Ok(DatabaseType::SQLCipher),
        "duckdb" | "duck_db" | "duck" => Ok(DatabaseType::DuckDb),
        "clickhouse" => Ok(DatabaseType::ClickHouse),
        "firebird" => Ok(DatabaseType::Firebird),
        "oracle" => Ok(DatabaseType::Oracle),
        "db2" => Ok(DatabaseType::DB2),
        "h2" => Ok(DatabaseType::H2),
        "snowflake" => Ok(DatabaseType::Snowflake),
        "tdengine" | "td" => Ok(DatabaseType::TDengine),
        "trino" => Ok(DatabaseType::Trino),
        "presto" => Ok(DatabaseType::Presto),
        "rqlite" => Ok(DatabaseType::RQLite),
        "turso" | "libsql" => Ok(DatabaseType::Turso),
        "cockroachdb" | "cockroach" => Ok(DatabaseType::CockroachDB),
        "redshift" => Ok(DatabaseType::Redshift),
        "mariadb" => Ok(DatabaseType::MariaDB),
        "tidb" => Ok(DatabaseType::TiDB),
        "oceanbase" => Ok(DatabaseType::OceanBase),
        "oceanbase-oracle" | "oceanbase_oracle" => Ok(DatabaseType::OceanbaseOracle),
        "tdsql" => Ok(DatabaseType::TDSQL),
        "polardb" => Ok(DatabaseType::PolarDB),
        "dameng" | "dm" | "dm8" | "dm8_oracle" | "dm8oracle" => Ok(DatabaseType::Dameng),
        "kingbasees" | "kingbase" => Ok(DatabaseType::KingbaseES),
        "gaussdb" | "gauss" => Ok(DatabaseType::GaussDB),
        "highgo" => Ok(DatabaseType::HighGo),
        "uxdb" => Ok(DatabaseType::UXDB),
        "opengauss" => Ok(DatabaseType::OpenGauss),
        "gbase8c" | "gbase_8c" => Ok(DatabaseType::GBase8c),
        "xugudb" | "xugu" => Ok(DatabaseType::XuguDB),
        "gbase8a" | "gbase_8a" => Ok(DatabaseType::GBase8a),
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
        "hana" | "sap_hana" => Ok(DatabaseType::Hana),
        "teradata" => Ok(DatabaseType::Teradata),
        "vertica" => Ok(DatabaseType::Vertica),
        "exasol" => Ok(DatabaseType::Exasol),
        "bigquery" | "google_bigquery" => Ok(DatabaseType::BigQuery),
        "informix" => Ok(DatabaseType::Informix),
        "kylin" => Ok(DatabaseType::Kylin),
        "cassandra" => Ok(DatabaseType::Cassandra),
        "scylladb" => Ok(DatabaseType::ScyllaDB),
        "iris" | "intersystems_iris" => Ok(DatabaseType::Iris),
        "access" | "ms_access" | "microsoft_access" => Ok(DatabaseType::Access),
        _ => Err(format!("Unsupported database type: {}", db_type)),
    }
}

/// Returns true for database types that operate on local files rather than network connections.
/// SSH tunneling is not applicable for these types.
pub(crate) fn is_file_based_db(db_type: &crate::database::DatabaseType) -> bool {
    matches!(
        db_type,
        crate::database::DatabaseType::SQLite
            | crate::database::DatabaseType::SQLCipher
            | crate::database::DatabaseType::DuckDb
    )
}

async fn resolve_connection_host_port(
    connection_id: &str,
    config: &ConnectionConfig,
    tunnels: &TunnelManager,
    allow_direct_fallback: bool,
) -> Result<((String, u16), bool), String> {
    let has_enabled_ssh = !is_file_based_db(&config.db_type)
        && config
            .transport_layers
            .iter()
            .any(crate::ssh::config::TransportLayerConfig::enabled);
    if !has_enabled_ssh {
        tunnels.release(connection_id);
        return Ok(((config.host.clone(), config.port), false));
    }
    if let Err(err) = crate::entitlement::gate_ssh_tunnel() {
        if allow_direct_fallback {
            tunnels.release(connection_id);
            return Ok(((config.host.clone(), config.port), false));
        }
        return Err(err);
    }
    match start_transport_layers(
        connection_id,
        &config.transport_layers,
        &config.host,
        config.port,
        tunnels,
        true,
    )
    .await?
    {
        Some(port) => Ok((("127.0.0.1".into(), port), true)),
        None => Ok(((config.host.clone(), config.port), false)),
    }
}

/// Resolve the effective host and port for an established session recovery.
/// If enabled transport layers require SSH and the entitlement is missing,
/// returns an entitlement error without releasing the tunnel or falling back
/// to a direct connection.
pub async fn connection_host_port(
    connection_id: &str,
    config: &ConnectionConfig,
    tunnels: &TunnelManager,
) -> Result<(String, u16), String> {
    resolve_connection_host_port(connection_id, config, tunnels, false)
        .await
        .map(|(endpoint, _)| endpoint)
}

/// Resolve the effective host and port for an explicit connect or test attempt,
/// falling back to a direct connection when the entitlement does not cover SSH.
pub(crate) async fn connection_host_port_or_direct(
    connection_id: &str,
    config: &ConnectionConfig,
    tunnels: &TunnelManager,
) -> Result<((String, u16), bool), String> {
    resolve_connection_host_port(connection_id, config, tunnels, true).await
}

#[cfg(test)]
mod ssh_recovery_tests {
    use super::*;
    use crate::database::DatabaseType;
    use crate::ssh::config::TransportLayerConfig;

    fn ssh_layer(enabled: bool) -> TransportLayerConfig {
        TransportLayerConfig::Ssh(
            serde_json::from_value(serde_json::json!({
                "enabled": enabled,
                "host": "bastion.example.test",
                "port": 22,
                "username": "ops",
            }))
            .unwrap(),
        )
    }

    #[tokio::test]
    async fn recovery_requires_entitlement_while_explicit_attempt_falls_back_direct() {
        let tunnels = TunnelManager::new();
        let config = ConnectionConfig::new(DatabaseType::PostgreSQL, "db.internal", 5432, "user")
            .with_transport_layers(vec![ssh_layer(true)]);

        let err = connection_host_port("conn-1", &config, &tunnels)
            .await
            .expect_err("recovery must fail without entitlement");
        assert!(err.contains(crate::entitlement::ENTITLEMENT_ERROR_TYPE));

        let ((host, port), used_ssh) = connection_host_port_or_direct("conn-1", &config, &tunnels)
            .await
            .expect("explicit connect falls back to direct");
        assert_eq!(
            (host.as_str(), port, used_ssh),
            ("db.internal", 5432, false)
        );

        let disabled = ConnectionConfig::new(DatabaseType::PostgreSQL, "db.internal", 5432, "user")
            .with_transport_layers(vec![ssh_layer(false)]);
        assert_eq!(
            connection_host_port("conn-1", &disabled, &tunnels)
                .await
                .unwrap(),
            ("db.internal".to_string(), 5432)
        );

        let sqlite = ConnectionConfig::new(DatabaseType::SQLite, ":memory:", 0, "")
            .with_transport_layers(vec![ssh_layer(true)]);
        assert_eq!(
            connection_host_port("conn-1", &sqlite, &tunnels)
                .await
                .unwrap(),
            (":memory:".to_string(), 0)
        );
    }
}

#[cfg(test)]
mod jdbc_upgrade_smoke {
    use super::*;
    use crate::database::jdbc_bridge::download::bridge_jar_path;
    use crate::state::ServerConfig;

    #[tokio::test]
    #[ignore = "Downloads the release JAR to an isolated SQLKIT_JDBC_BRIDGE_JAR path"]
    async fn downloads_bridge_before_opening_a_saved_connection() {
        assert!(std::env::var_os("SQLKIT_JDBC_BRIDGE_JAR").is_some());
        let bridge = bridge_jar_path();
        let directory = bridge.parent().unwrap();
        assert!(!bridge.exists());
        let old_jar = tempfile::Builder::new()
            .prefix("jdbc-bridge-old-")
            .suffix(".jar")
            .tempfile_in(directory)
            .unwrap();
        let database_dir = tempfile::tempdir().unwrap();
        let database = database_dir.path().join("upgrade.duckdb");
        let mut config = ServerConfig::new(
            "Upgrade smoke test".into(),
            "duckdb".into(),
            database.to_str().unwrap().into(),
            0,
            String::new(),
        );
        config.connect_timeout_secs = 2;

        let started = std::time::Instant::now();
        let state = crate::state::AppState::new();
        state
            .configs
            .write()
            .await
            .insert(config.id.clone(), config.clone());
        let connection = state.ensure_connection(&config.id).await.unwrap();
        assert!(bridge.is_file());
        assert!(old_jar.path().is_file());
        assert_eq!(
            connection
                .execute_query("SELECT 42 AS answer")
                .await
                .unwrap()
                .rows
                .len(),
            1
        );
        connection.disconnect().await.unwrap();
        let elapsed = started.elapsed();

        let status = crate::commands::server::test_connection(config)
            .await
            .unwrap();
        assert!(status.is_connected);
        eprintln!("Cold JDBC connection completed in {elapsed:?}");
    }
}
