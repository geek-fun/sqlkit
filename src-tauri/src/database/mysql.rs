//! MySQL database adapter implementation.
//!
//! This module provides a concrete implementation of the `DatabaseAdapter` trait
//! for MySQL databases using mysql_async with connection pooling support.

use crate::database::{
    adapter::DatabaseAdapter,
    config::{ConnectionConfig, SslMode},
    error::{DbError, DbResult},
    pool::ConnectionPool,
    types::{
        ColumnInfo, ConnectionStatus, DatabaseSchema, ForeignKeyInfo, IndexInfo, ObjectInfo,
        QueryResult, QueryRow, QueryValue, TableInfo, TriggerInfo,
    },
};
use async_trait::async_trait;
use log;
use mysql_async::{
    consts::ColumnType, prelude::*, ClientIdentity, Conn, OptsBuilder, Pool, PoolConstraints,
    PoolOpts, Row, SslOpts, Value,
};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Convert MySQL error to DbError with detailed information for query errors.
fn mysql_error_to_db_error(error: mysql_async::Error) -> DbError {
    if matches!(error, mysql_async::Error::Url(_)) {
        return DbError::Configuration(error.to_string());
    }
    if error.is_fatal() {
        return DbError::Connection(error.to_string());
    }
    if let mysql_async::Error::Server(server_error) = &error {
        if server_error.state.starts_with("28") {
            return DbError::Authentication(server_error.message.clone());
        }
        let mut details = vec![server_error.message.clone()];
        details.push(format!("[Error Code: {}]", server_error.code));
        details.push(format!("[SQL State: {}]", server_error.state));
        DbError::QueryExecution(details.join(" "))
    } else {
        DbError::QueryExecution(error.to_string())
    }
}

/// Convert MySQL connection error to DbError with detailed information.
/// Handles authentication failures and connection errors specifically.
fn mysql_connection_error_to_db_error(error: mysql_async::Error) -> DbError {
    if let mysql_async::Error::Server(server_error) = &error {
        // MySQL access denied errors: error code 1045 (28000)
        // MySQL unknown database errors: error code 1049 (42000)
        let is_auth_error = server_error.code == 1045 || server_error.state.starts_with("28");

        if is_auth_error {
            DbError::Authentication(format!("{} - {}", server_error.message, server_error.state))
        } else {
            DbError::Connection(format!(
                "{} [Error Code: {}]",
                server_error.message, server_error.code
            ))
        }
    } else {
        DbError::Connection(error.to_string())
    }
}

/// Configuration key for query timeout in milliseconds.
/// Use this key in ConnectionConfig options to set a timeout for query execution.
/// Example: `config.with_option(STATEMENT_TIMEOUT_KEY, "5000")` for 5 second timeout.
const STATEMENT_TIMEOUT_KEY: &str = "statement_timeout";

/// MySQL connection pool wrapper.
pub struct MySQLPool {
    pool: Pool,
}

#[async_trait]
impl ConnectionPool for MySQLPool {
    type Connection = Conn;

    async fn get_connection(&self) -> DbResult<Arc<Self::Connection>> {
        // Note: Similar to PostgresPool, this method has limitations with mysql_async's pool design
        // The pool uses internal connection guards that are better accessed directly
        Err(DbError::UnsupportedOperation(
            "Direct connection access not supported with mysql_async pool - use pool.get_conn() directly"
                .to_string(),
        ))
    }

    async fn return_connection(&self, _connection: Arc<Self::Connection>) -> DbResult<()> {
        // Connection is automatically returned when dropped
        Ok(())
    }

    fn active_connections(&self) -> usize {
        // Note: mysql_async doesn't expose detailed pool statistics
        // Returning 0 as a placeholder since actual metrics are not available
        0
    }

    fn idle_connections(&self) -> usize {
        // Note: mysql_async doesn't expose detailed pool statistics
        // Returning 0 as a placeholder since actual metrics are not available
        0
    }

    fn max_connections(&self) -> usize {
        // Note: mysql_async doesn't expose pool configuration after creation
        // Returning default value as actual configuration is not accessible
        10
    }

    async fn close(&self) -> DbResult<()> {
        // Disconnect all connections in the pool
        self.pool
            .clone()
            .disconnect()
            .await
            .map_err(|e| DbError::PoolError(format!("Failed to close pool: {}", e)))?;
        Ok(())
    }

    async fn health_check(&self) -> DbResult<()> {
        let mut conn = self
            .pool
            .get_conn()
            .await
            .map_err(|e| DbError::PoolError(format!("Health check failed: {}", e)))?;

        conn.query_drop("SELECT 1")
            .await
            .map_err(|e| DbError::PoolError(format!("Health check query failed: {}", e)))?;

        Ok(())
    }
}

/// Try to read a column value as String, falling back to UTF-8 decoded bytes
/// if the direct String conversion fails. This handles cases where mysql_async's
/// `FromValue<String>` fails on certain INFORMATION_SCHEMA virtual table columns
/// due to charset/collation differences between the virtual table encoding
/// and the connection's character set.
fn get_str(row: &Row, idx: usize) -> String {
    row.get_opt::<String, _>(idx)
        .and_then(|r| r.ok())
        .or_else(|| {
            row.get_opt::<Vec<u8>, _>(idx)
                .and_then(|r| r.ok())
                .map(|b| String::from_utf8_lossy(&b).to_string())
        })
        .unwrap_or_default()
}

fn get_str_by_name(row: &Row, name: &str) -> String {
    row.get_opt::<String, _>(name)
        .and_then(|r| r.ok())
        .or_else(|| {
            row.get_opt::<Vec<u8>, _>(name)
                .and_then(|r| r.ok())
                .map(|b| String::from_utf8_lossy(&b).to_string())
        })
        .unwrap_or_default()
}

fn get_opt_str(row: &Row, idx: usize) -> Option<String> {
    row.get_opt::<String, _>(idx)
        .and_then(|r| r.ok())
        .or_else(|| {
            row.get_opt::<Vec<u8>, _>(idx)
                .and_then(|r| r.ok())
                .map(|b| String::from_utf8_lossy(&b).to_string())
        })
}

/// MySQL database adapter.
pub struct MySQLAdapter {
    pub(crate) config: ConnectionConfig,
    pool: Option<Arc<MySQLPool>>,
    // Store the raw pool for internal use
    raw_pool: Option<Pool>,
    session: tokio::sync::Mutex<Option<Conn>>,
}

impl MySQLAdapter {
    /// Create a new MySQL adapter with the given configuration.
    pub fn new(config: ConnectionConfig) -> Self {
        Self {
            config,
            pool: None,
            raw_pool: None,
            session: tokio::sync::Mutex::new(None),
        }
    }

    /// Build MySQL connection options.
    fn build_connection_opts(&self) -> DbResult<OptsBuilder> {
        let mut opts = OptsBuilder::default()
            .ip_or_hostname(&self.config.host)
            .tcp_port(self.config.port)
            .user(Some(&self.config.username));

        if let Some(ref password) = self.config.password {
            opts = opts.pass(Some(password));
        }

        if let Some(ref database) = self.config.database {
            opts = opts.db_name(Some(database));
        }

        // Configure SSL/TLS
        match self.config.ssl_mode {
            SslMode::Disable => {
                opts = opts.ssl_opts(None);
            }
            SslMode::Prefer | SslMode::Require => {
                let mut ssl_opts = SslOpts::default().with_danger_accept_invalid_certs(true);

                if let (Some(ref cert), Some(ref key)) =
                    (&self.config.ssl_client_cert, &self.config.ssl_client_key)
                {
                    ssl_opts = ssl_opts.with_client_identity(Some(ClientIdentity::new(
                        std::path::PathBuf::from(cert).into(),
                        std::path::PathBuf::from(key).into(),
                    )));
                }

                opts = opts.ssl_opts(Some(ssl_opts));
            }
            SslMode::VerifyCA => {
                let mut ssl_opts = SslOpts::default().with_danger_skip_domain_validation(true);

                if let Some(ref ca_cert) = self.config.ssl_ca_cert {
                    let ca_path: std::path::PathBuf = ca_cert.into();
                    ssl_opts = ssl_opts.with_root_certs(vec![ca_path.into()]);
                }

                if let (Some(ref cert), Some(ref key)) =
                    (&self.config.ssl_client_cert, &self.config.ssl_client_key)
                {
                    ssl_opts = ssl_opts.with_client_identity(Some(ClientIdentity::new(
                        std::path::PathBuf::from(cert).into(),
                        std::path::PathBuf::from(key).into(),
                    )));
                }

                opts = opts.ssl_opts(Some(ssl_opts));
            }
            SslMode::VerifyFull => {
                let mut ssl_opts = SslOpts::default();

                if let Some(ref ca_cert) = self.config.ssl_ca_cert {
                    let ca_path: std::path::PathBuf = ca_cert.into();
                    ssl_opts = ssl_opts.with_root_certs(vec![ca_path.into()]);
                }

                if let (Some(ref cert), Some(ref key)) =
                    (&self.config.ssl_client_cert, &self.config.ssl_client_key)
                {
                    ssl_opts = ssl_opts.with_client_identity(Some(ClientIdentity::new(
                        std::path::PathBuf::from(cert).into(),
                        std::path::PathBuf::from(key).into(),
                    )));
                }

                opts = opts.ssl_opts(Some(ssl_opts));
            }
        }

        // Note: tcp_connect_timeout method removed in newer mysql_async versions
        // Connection timeout is handled at TCP level

        // Apply pool configuration
        let pool_opts = PoolOpts::default()
            .with_constraints(
                PoolConstraints::new(
                    self.config.pool_config.min_connections as usize,
                    self.config.pool_config.max_connections as usize,
                )
                .unwrap(),
            )
            .with_inactive_connection_ttl(self.config.pool_config.idle_timeout);
        // Note: with_ttl method removed in newer versions

        opts = opts.pool_opts(pool_opts);

        Ok(opts)
    }

    /// Convert a mysql_async Row to QueryRow.
    fn row_to_query_row(row: Row) -> DbResult<QueryRow> {
        let mut query_row = HashMap::new();
        let columns = row.columns_ref();

        for (idx, column) in columns.iter().enumerate() {
            let name = column.name_str().to_string();
            // Use safe conversion with fallback
            let value = Self::convert_value_safe(&row, idx);
            query_row.insert(name, value);
        }

        Ok(query_row)
    }

    /// Safely convert a MySQL value to QueryValue with fallback.
    fn convert_value_safe(row: &Row, idx: usize) -> QueryValue {
        match Self::convert_value(row, idx) {
            Ok(value) => value,
            Err(_) => {
                // Fallback to string representation
                match row.get::<Value, _>(idx) {
                    Some(val) => QueryValue::String(format!("{:?}", val)),
                    None => QueryValue::Null,
                }
            }
        }
    }

    /// Convert a MySQL value to QueryValue.
    fn convert_value(row: &Row, idx: usize) -> DbResult<QueryValue> {
        let value: Value = row
            .get(idx)
            .ok_or_else(|| DbError::TypeConversion(format!("Column {} not found", idx)))?;

        match value {
            Value::NULL => Ok(QueryValue::Null),
            Value::Bytes(bytes) => {
                let column = &row.columns_ref()[idx];
                let kind = column.column_type();
                if column.character_set() == 63
                    && matches!(
                        kind,
                        ColumnType::MYSQL_TYPE_BLOB
                            | ColumnType::MYSQL_TYPE_TINY_BLOB
                            | ColumnType::MYSQL_TYPE_MEDIUM_BLOB
                            | ColumnType::MYSQL_TYPE_LONG_BLOB
                            | ColumnType::MYSQL_TYPE_STRING
                            | ColumnType::MYSQL_TYPE_VAR_STRING
                            | ColumnType::MYSQL_TYPE_VARCHAR
                            | ColumnType::MYSQL_TYPE_GEOMETRY
                    )
                {
                    return Ok(QueryValue::Bytes(bytes));
                }
                match String::from_utf8(bytes.clone()) {
                    Ok(text) => {
                        let numeric = match kind {
                            ColumnType::MYSQL_TYPE_TINY
                            | ColumnType::MYSQL_TYPE_SHORT
                            | ColumnType::MYSQL_TYPE_LONG
                            | ColumnType::MYSQL_TYPE_LONGLONG
                            | ColumnType::MYSQL_TYPE_INT24
                            | ColumnType::MYSQL_TYPE_YEAR => {
                                text.parse::<i64>().ok().map(QueryValue::Int)
                            }
                            ColumnType::MYSQL_TYPE_FLOAT | ColumnType::MYSQL_TYPE_DOUBLE => {
                                text.parse::<f64>().ok().map(QueryValue::Float)
                            }
                            _ => None,
                        };
                        Ok(numeric.unwrap_or(QueryValue::String(text)))
                    }
                    Err(_) => Ok(QueryValue::Bytes(bytes)),
                }
            }
            Value::Int(i) => Ok(QueryValue::Int(i)),
            Value::UInt(u) => Ok(i64::try_from(u)
                .map(QueryValue::Int)
                .unwrap_or_else(|_| QueryValue::String(u.to_string()))),
            Value::Float(f) => Ok(QueryValue::Float(f as f64)),
            Value::Double(d) => Ok(QueryValue::Float(d)),
            Value::Date(year, month, day, hour, minute, second, micros) => {
                let datetime = format!(
                    "{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:06}",
                    year, month, day, hour, minute, second, micros
                );
                Ok(QueryValue::DateTime(datetime))
            }
            Value::Time(is_neg, days, hours, minutes, seconds, micros) => {
                let sign = if is_neg { "-" } else { "" };
                let time = format!(
                    "{}{}d {:02}:{:02}:{:02}.{:06}",
                    sign, days, hours, minutes, seconds, micros
                );
                Ok(QueryValue::String(time))
            }
        }
    }

    /// Get a connection from the pool.
    async fn get_conn(&self) -> DbResult<Conn> {
        let pool = self
            .raw_pool
            .as_ref()
            .ok_or_else(|| DbError::Connection("Not connected".to_string()))?;

        let mut connection = pool
            .get_conn()
            .await
            .map_err(mysql_connection_error_to_db_error)?;
        if connection.ping().await.is_err_and(|error| error.is_fatal()) {
            drop(connection);
            connection = pool
                .get_conn()
                .await
                .map_err(mysql_connection_error_to_db_error)?;
            if let Err(error) = connection.ping().await {
                if error.is_fatal() {
                    return Err(mysql_connection_error_to_db_error(error));
                }
            }
        }
        Ok(connection)
    }

    fn quote_object(object: &str) -> DbResult<String> {
        if object.is_empty() || object.len() > 256 {
            return Err(DbError::InvalidQuery(format!(
                "Invalid object identifier: '{}'",
                object
            )));
        }
        for part in object.split('.') {
            if part == "*" {
                continue;
            }
            let trimmed = part.trim_matches('`');
            let valid = !trimmed.is_empty()
                && trimmed
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_')
                && !trimmed.chars().next().unwrap().is_ascii_digit();
            if !valid {
                return Err(DbError::InvalidQuery(format!(
                    "Invalid object identifier: '{}'",
                    object
                )));
            }
        }
        Ok(object
            .split('.')
            .map(|part| {
                if part == "*" {
                    "*".to_string()
                } else {
                    format!("`{}`", part.trim_matches('`'))
                }
            })
            .collect::<Vec<_>>()
            .join("."))
    }

    fn validate_user(grantee: &str) -> DbResult<String> {
        let valid = !grantee.is_empty()
            && grantee.len() <= 64
            && grantee
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
            && !grantee.chars().next().unwrap().is_ascii_digit();
        if !valid {
            return Err(DbError::InvalidQuery(format!(
                "Invalid user name: '{}'",
                grantee
            )));
        }
        Ok(grantee.to_string())
    }

    fn validate_privilege(privilege: &str) -> DbResult<String> {
        const PRIVILEGES: &[&str] = &[
            "SELECT",
            "INSERT",
            "UPDATE",
            "DELETE",
            "CREATE",
            "DROP",
            "RELOAD",
            "SHUTDOWN",
            "PROCESS",
            "FILE",
            "REFERENCES",
            "INDEX",
            "ALTER",
            "SHOW DATABASES",
            "SUPER",
            "CREATE TEMPORARY TABLES",
            "LOCK TABLES",
            "EXECUTE",
            "REPLICATION SLAVE",
            "REPLICATION CLIENT",
            "CREATE VIEW",
            "SHOW VIEW",
            "CREATE ROUTINE",
            "ALTER ROUTINE",
            "CREATE USER",
            "EVENT",
            "TRIGGER",
            "CREATE TABLESPACE",
            "CREATE ROLE",
            "DROP ROLE",
            "ALL",
            "ALL PRIVILEGES",
        ];
        let mut validated = Vec::new();
        for part in privilege.split(',') {
            let trimmed = part.trim().to_uppercase();
            if trimmed.is_empty() || !PRIVILEGES.contains(&trimmed.as_str()) {
                return Err(DbError::InvalidQuery(format!(
                    "Unsupported privilege: '{}'. Supported: {}",
                    part.trim(),
                    PRIVILEGES.join(", ")
                )));
            }
            validated.push(trimmed);
        }
        Ok(validated.join(", "))
    }
}

/// Check if a mysql_async error is SSL/TLS related.
fn is_ssl_error(e: &mysql_async::Error) -> bool {
    let msg = e.to_string().to_lowercase();
    msg.contains("ssl")
        || msg.contains("tls")
        || msg.contains("certificate")
        || msg.contains("handshake")
}

#[async_trait]
impl DatabaseAdapter for MySQLAdapter {
    type Pool = MySQLPool;

    async fn connect(&mut self) -> DbResult<()> {
        let opts = self.build_connection_opts()?;
        let pool = Pool::new(opts.clone());
        let conn_timeout = Duration::from_secs(self.config.connect_timeout_secs);

        // mysql_async removed tcp_connect_timeout in v0.34, so we wrap the
        // connection ourselves to prevent hanging on unresponsive hosts
        let mut conn = match tokio::time::timeout(conn_timeout, Conn::new(opts)).await {
            Ok(Ok(conn)) => conn,
            Ok(Err(e)) if self.config.ssl_mode == SslMode::Prefer && is_ssl_error(&e) => {
                log::warn!(
                    "SSL handshake failed with Prefer mode, retrying without SSL: {}",
                    e
                );

                self.config.ssl_mode = SslMode::Disable;
                let fallback_opts = self.build_connection_opts()?;
                self.config.ssl_mode = SslMode::Prefer;

                let fallback_pool = Pool::new(fallback_opts.clone());
                let mut conn = tokio::time::timeout(conn_timeout, Conn::new(fallback_opts))
                    .await
                    .map_err(|_| {
                        DbError::Connection(format!(
                            "Connection timed out after {} seconds",
                            self.config.connect_timeout_secs
                        ))
                    })?
                    .map_err(|retry_err| {
                        DbError::Connection(format!(
                            "Connection failed even without SSL: {}",
                            retry_err
                        ))
                    })?;

                tokio::time::timeout(conn_timeout, conn.query_drop("SELECT 1"))
                    .await
                    .map_err(|_| {
                        DbError::Connection(format!(
                            "Connection verification timed out after {} seconds",
                            self.config.connect_timeout_secs
                        ))
                    })?
                    .map_err(mysql_connection_error_to_db_error)?;

                *self.session.get_mut() = Some(conn);

                self.raw_pool = Some(fallback_pool.clone());
                self.pool = Some(Arc::new(MySQLPool {
                    pool: fallback_pool,
                }));

                return Ok(());
            }
            Ok(Err(e)) => return Err(mysql_connection_error_to_db_error(e)),
            Err(_) => {
                return Err(DbError::Connection(format!(
                    "Connection timed out after {} seconds",
                    self.config.connect_timeout_secs
                )))
            }
        };

        tokio::time::timeout(conn_timeout, conn.query_drop("SELECT 1"))
            .await
            .map_err(|_| {
                DbError::Connection(format!(
                    "Connection verification timed out after {} seconds",
                    self.config.connect_timeout_secs
                ))
            })?
            .map_err(mysql_connection_error_to_db_error)?;

        *self.session.get_mut() = Some(conn);

        self.raw_pool = Some(pool.clone());
        self.pool = Some(Arc::new(MySQLPool { pool }));

        Ok(())
    }

    async fn disconnect(&mut self) -> DbResult<()> {
        let session_result = match self.session.get_mut().take() {
            Some(connection) => connection
                .disconnect()
                .await
                .map_err(mysql_connection_error_to_db_error),
            None => Ok(()),
        };
        let pool_result = match self.pool.take() {
            Some(pool) => pool.close().await,
            None => Ok(()),
        };
        self.raw_pool = None;
        session_result.and(pool_result)
    }

    async fn test_connection(&self) -> DbResult<ConnectionStatus> {
        let mut session = self.session.lock().await;
        let conn = session
            .as_mut()
            .ok_or_else(|| DbError::Connection("Not connected".into()))?;

        // Get server version — VERSION() is never NULL on standard MySQL
        // but may be NULL on MySQL-compatible databases like OceanBase
        let version_row: Option<Row> = conn
            .query_first("SELECT VERSION() as version")
            .await
            .map_err(mysql_error_to_db_error)?;
        let server_version = match version_row {
            Some(ref row) => match row.get_opt::<String, _>("version") {
                Some(Ok(val)) => Some(val),
                _ => None,
            },
            None => None,
        };

        // Get current database and user
        // DATABASE() returns NULL when no database is selected; USER() is
        // expected to be non-NULL but treat as optional for safety
        let db_row: Option<Row> = conn
            .query_first("SELECT DATABASE() as db, USER() as user")
            .await
            .map_err(mysql_error_to_db_error)?;
        let (current_database, current_user) = match db_row {
            Some(ref row) => {
                let db = match row.get_opt::<String, _>("db") {
                    Some(Ok(val)) => Some(val),
                    _ => None,
                };
                let user = match row.get_opt::<String, _>("user") {
                    Some(Ok(val)) => Some(val),
                    _ => None,
                };
                (db, user)
            }
            None => (None, None),
        };

        Ok(ConnectionStatus {
            is_connected: true,
            server_version,
            current_database,
            current_user,
            metadata: HashMap::new(),
        })
    }

    async fn execute_query(&self, query: &str) -> DbResult<QueryResult> {
        let mut session = self.session.lock().await;
        let conn = session
            .as_mut()
            .ok_or_else(|| DbError::Connection("Not connected".into()))?;
        let start = Instant::now();

        // Check if we have a query timeout configured
        let timeout = self
            .config
            .options
            .get(STATEMENT_TIMEOUT_KEY)
            .and_then(|v| v.parse::<u64>().ok())
            .map(Duration::from_millis);

        let execute = async {
            let mut stream = conn
                .query_iter(query)
                .await
                .map_err(mysql_error_to_db_error)?;
            let mut result_sets = Vec::new();
            let mut affected = 0;
            loop {
                let columns = stream.columns().unwrap_or_default();
                if columns.is_empty() {
                    affected += stream.affected_rows();
                } else {
                    let mut current = QueryResult::with_columns(
                        columns.iter().map(|c| c.name_str().to_string()).collect(),
                        columns
                            .iter()
                            .map(|c| format!("{:?}", c.column_type()))
                            .collect(),
                    );
                    while let Some(row) = stream.next().await.map_err(mysql_error_to_db_error)? {
                        current.add_row(Self::row_to_query_row(row)?);
                    }
                    result_sets.push(current);
                    if stream.columns().is_none() {
                        break;
                    }
                    continue;
                }
                stream.next().await.map_err(mysql_error_to_db_error)?;
                if stream.columns().is_none() {
                    break;
                }
            }
            stream
                .drop_result()
                .await
                .map_err(mysql_error_to_db_error)?;
            let result = if result_sets.len() > 1 {
                let mut result = result_sets.last().unwrap().clone();
                result.result_sets = result_sets;
                result
            } else {
                result_sets
                    .pop()
                    .unwrap_or_else(|| QueryResult::affected(affected))
            };
            Ok::<_, DbError>(result)
        };
        let result = if let Some(duration) = timeout {
            tokio::time::timeout(duration, execute)
                .await
                .map_err(|_| DbError::Timeout(format!("Query timed out after {:?}", duration)))??
        } else {
            execute.await?
        };
        Ok(result.with_execution_time(start.elapsed().as_millis() as u64))
    }

    async fn list_databases(&self) -> DbResult<Vec<DatabaseSchema>> {
        let mut conn = self.get_conn().await?;

        let query = "SHOW DATABASES";
        let rows: Vec<Row> = conn.query(query).await.map_err(mysql_error_to_db_error)?;

        let databases = rows
            .into_iter()
            .map(|row| {
                let name: String = row.get(0).unwrap();
                let is_system = matches!(
                    name.as_str(),
                    "mysql" | "information_schema" | "performance_schema" | "sys"
                );
                DatabaseSchema {
                    name,
                    description: None,
                    is_system,
                    metadata: HashMap::new(),
                }
            })
            .collect();

        Ok(databases)
    }

    async fn list_schemas(&self, database: Option<&str>) -> DbResult<Vec<String>> {
        // MySQL doesn't have separate schemas like PostgreSQL.
        // In MySQL, databases are the top-level namespace.
        // When a specific database is requested (e.g., from the sidebar tree),
        // return just that one — otherwise return all databases.
        if let Some(db) = database {
            return Ok(vec![db.to_string()]);
        }
        let databases = self.list_databases().await?;
        Ok(databases.into_iter().map(|db| db.name).collect())
    }

    async fn list_tables(
        &self,
        database: Option<&str>,
        _schema: Option<&str>,
    ) -> DbResult<Vec<TableInfo>> {
        let mut conn = self.get_conn().await?;

        // If a specific database is requested, use it
        let db_name = database.or(self.config.database.as_deref());

        let query = if let Some(db) = db_name {
            format!("SHOW FULL TABLES FROM `{}`", db)
        } else {
            "SHOW FULL TABLES".to_string()
        };

        let rows: Vec<Row> = conn.query(&query).await.map_err(mysql_error_to_db_error)?;

        let tables = rows
            .into_iter()
            .map(|row| {
                let name: String = row.get(0).unwrap();
                let table_type_raw: String = row.get(1).unwrap();
                let table_type = if table_type_raw.to_uppercase() == "BASE TABLE" {
                    "TABLE".to_string()
                } else {
                    table_type_raw.to_uppercase()
                };

                TableInfo {
                    schema: db_name.map(|s| s.to_string()),
                    name,
                    table_type,
                    row_count: None,
                    size_bytes: None,
                    description: None,
                    metadata: HashMap::new(),
                }
            })
            .collect();

        Ok(tables)
    }

    async fn list_columns(
        &self,
        database: Option<&str>,
        _schema: Option<&str>,
        table: &str,
    ) -> DbResult<Vec<ColumnInfo>> {
        let mut conn = self.get_conn().await?;

        // If a specific database is requested, use it
        let db_name = database
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let query = "SELECT 
                COLUMN_NAME,
                DATA_TYPE,
                IS_NULLABLE,
                COLUMN_DEFAULT,
                CHARACTER_MAXIMUM_LENGTH,
                NUMERIC_PRECISION,
                NUMERIC_SCALE,
                COLUMN_KEY,
                EXTRA,
                COLUMN_COMMENT
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
            ORDER BY ORDINAL_POSITION";

        let rows: Vec<Row> = conn
            .exec(query, (db_name, table))
            .await
            .map_err(mysql_error_to_db_error)?;

        let columns = rows
            .into_iter()
            .map(|row| {
                let name: String = get_str(&row, 0);
                let data_type: String = get_str(&row, 1);
                let is_nullable: String = get_str(&row, 2);
                let default_value: Option<String> = get_opt_str(&row, 3);
                let max_length: Option<u32> = row.get_opt(4).and_then(|r| r.ok()).flatten();
                let precision: Option<u32> = row.get_opt(5).and_then(|r| r.ok()).flatten();
                let scale: Option<u32> = row.get_opt(6).and_then(|r| r.ok()).flatten();
                let column_key: String = get_str_by_name(&row, "COLUMN_KEY");
                let extra: String = get_str(&row, 8);
                let description: Option<String> = get_opt_str(&row, 9);

                let is_primary_key = column_key.eq_ignore_ascii_case("PRI");
                let is_auto_increment = extra.to_uppercase().contains("AUTO_INCREMENT");

                ColumnInfo {
                    name,
                    data_type,
                    nullable: is_nullable.to_uppercase() == "YES",
                    default_value,
                    is_primary_key,
                    is_auto_increment,
                    max_length,
                    precision,
                    scale,
                    description,
                    metadata: HashMap::new(),
                }
            })
            .collect();

        Ok(columns)
    }

    async fn get_table_info(
        &self,
        database: Option<&str>,
        _schema: Option<&str>,
        table: &str,
    ) -> DbResult<TableInfo> {
        let mut conn = self.get_conn().await?;

        // If a specific database is requested, use it
        let db_name = database
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        // Get basic table information
        let query = "SELECT 
                TABLE_NAME,
                TABLE_TYPE,
                TABLE_ROWS,
                DATA_LENGTH + INDEX_LENGTH as size_bytes,
                TABLE_COMMENT
            FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?";

        let row: Option<Row> = conn
            .exec_first(query, (db_name, table))
            .await
            .map_err(mysql_error_to_db_error)?;

        let row = row.ok_or_else(|| {
            DbError::TableNotFound(format!("Table {}.{} not found", db_name, table))
        })?;

        let name: String = row.get(0).unwrap();
        let table_type_raw: String = row.get(1).unwrap();
        let table_type = if table_type_raw.to_uppercase() == "BASE TABLE" {
            "TABLE".to_string()
        } else {
            table_type_raw.to_uppercase()
        };
        let row_count: Option<u64> = row.get(2);
        let size_bytes: Option<u64> = row.get(3);
        let description: Option<String> = row.get(4);

        Ok(TableInfo {
            schema: Some(db_name.to_string()),
            name,
            table_type,
            row_count,
            size_bytes,
            description,
            metadata: HashMap::new(),
        })
    }

    async fn get_foreign_keys(
        &self,
        _database: Option<&str>,
        _schema: Option<&str>,
    ) -> DbResult<Vec<ForeignKeyInfo>> {
        let mut conn = self.get_conn().await?;

        let database_filter = match _database {
            Some(db) => format!("AND kcu.CONSTRAINT_SCHEMA = '{}'", db.replace('\'', "''")),
            None => String::new(),
        };

        let sql = format!(
            r#"
        SELECT
            kcu.CONSTRAINT_NAME AS constraint_name,
            kcu.CONSTRAINT_SCHEMA AS source_schema,
            kcu.TABLE_NAME AS source_table,
            kcu.COLUMN_NAME AS source_column,
            kcu.REFERENCED_TABLE_SCHEMA AS target_schema,
            kcu.REFERENCED_TABLE_NAME AS target_table,
            kcu.REFERENCED_COLUMN_NAME AS target_column,
            rc.UPDATE_RULE,
            rc.DELETE_RULE
        FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
        LEFT JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS rc
            ON kcu.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
            AND kcu.CONSTRAINT_SCHEMA = rc.CONSTRAINT_SCHEMA
        WHERE kcu.REFERENCED_TABLE_NAME IS NOT NULL
        {database_filter}
        ORDER BY kcu.CONSTRAINT_SCHEMA, kcu.TABLE_NAME, kcu.ORDINAL_POSITION
        "#,
        );

        let rows: Vec<Row> = conn.query(sql).await.map_err(mysql_error_to_db_error)?;

        let mut fk_map: std::collections::HashMap<String, ForeignKeyInfo> =
            std::collections::HashMap::new();

        for row in rows {
            let constraint_name: String =
                row.get::<String, _>("constraint_name").unwrap_or_default();
            let source_table: String = row.get::<String, _>("source_table").unwrap_or_default();
            let source_column: String = row.get::<String, _>("source_column").unwrap_or_default();
            let target_schema: Option<String> =
                row.get::<Option<String>, _>("target_schema").flatten();
            let target_table: String = row.get::<String, _>("target_table").unwrap_or_default();
            let target_column: String = row.get::<String, _>("target_column").unwrap_or_default();
            let on_update: Option<String> = row.get::<Option<String>, _>("UPDATE_RULE").flatten();
            let on_delete: Option<String> = row.get::<Option<String>, _>("DELETE_RULE").flatten();

            // Use constraint_name + source_table as key to handle same-named
            // constraints across different tables
            let key = format!("{}|{}", constraint_name, source_table);

            fk_map
                .entry(key)
                .and_modify(|fk| {
                    fk.columns.push(source_column.clone());
                    fk.referenced_columns.push(target_column.clone());
                })
                .or_insert(ForeignKeyInfo {
                    constraint_name: constraint_name.clone(),
                    source_table: source_table.clone(),
                    columns: vec![source_column],
                    referenced_schema: target_schema,
                    referenced_table: target_table,
                    referenced_columns: vec![target_column],
                    on_update,
                    on_delete,
                });
        }

        let foreign_keys: Vec<ForeignKeyInfo> = fk_map.into_values().collect();
        Ok(foreign_keys)
    }

    async fn list_views(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
    ) -> DbResult<Vec<ObjectInfo>> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let rows: Vec<Row> = conn
            .exec(
                "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'VIEW' AND TABLE_SCHEMA = ? ORDER BY TABLE_NAME",
                (db_name,),
            )
            .await
            .map_err(mysql_error_to_db_error)?;

        let views = rows
            .into_iter()
            .map(|row| {
                let name: String = row.get(0).unwrap();
                ObjectInfo {
                    name,
                    object_type: "VIEW".to_string(),
                    schema: Some(db_name.to_string()),
                    detail: None,
                }
            })
            .collect();

        Ok(views)
    }

    async fn list_procedures(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
    ) -> DbResult<Vec<ObjectInfo>> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let rows: Vec<Row> = conn
            .exec(
                "SELECT ROUTINE_NAME FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_TYPE = 'PROCEDURE' AND ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME",
                (db_name,),
            )
            .await
            .map_err(mysql_error_to_db_error)?;

        let procedures = rows
            .into_iter()
            .map(|row| {
                let name: String = row.get(0).unwrap();
                ObjectInfo {
                    name,
                    object_type: "PROCEDURE".to_string(),
                    schema: Some(db_name.to_string()),
                    detail: None,
                }
            })
            .collect();

        Ok(procedures)
    }

    async fn list_functions(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
    ) -> DbResult<Vec<ObjectInfo>> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let rows: Vec<Row> = conn
            .exec(
                "SELECT ROUTINE_NAME FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_TYPE = 'FUNCTION' AND ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME",
                (db_name,),
            )
            .await
            .map_err(mysql_error_to_db_error)?;

        let functions = rows
            .into_iter()
            .map(|row| {
                let name: String = row.get(0).unwrap();
                ObjectInfo {
                    name,
                    object_type: "FUNCTION".to_string(),
                    schema: Some(db_name.to_string()),
                    detail: None,
                }
            })
            .collect();

        Ok(functions)
    }

    async fn list_triggers(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        table: &str,
    ) -> DbResult<Vec<TriggerInfo>> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let rows: Vec<Row> = conn
            .exec(
                "SELECT TRIGGER_NAME, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT FROM INFORMATION_SCHEMA.TRIGGERS WHERE TRIGGER_SCHEMA = ? AND EVENT_OBJECT_TABLE = ?",
                (db_name, table),
            )
            .await
            .map_err(mysql_error_to_db_error)?;

        let triggers = rows
            .into_iter()
            .map(|row| {
                let name: String = row.get(0).unwrap();
                let action_timing: String = row.get(1).unwrap();
                let event: String = row.get(2).unwrap();
                let ddl: Option<String> = row.get(3);
                TriggerInfo {
                    name,
                    action_timing,
                    event,
                    ddl,
                }
            })
            .collect();

        Ok(triggers)
    }

    async fn list_indexes(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        table: &str,
    ) -> DbResult<Vec<IndexInfo>> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let query = format!("SHOW INDEX FROM `{}`.`{}`", db_name, table);
        let rows: Vec<Row> = conn.query(&query).await.map_err(mysql_error_to_db_error)?;

        // SHOW INDEX returns: Table, Non_unique, Key_name, Seq_in_index, Column_name, Collation, ...
        let mut index_map: std::collections::HashMap<String, IndexInfo> =
            std::collections::HashMap::new();

        for row in rows {
            let key_name: String = row.get(2).unwrap_or_default();
            let column_name = row
                .get::<Option<String>, _>(4)
                .flatten()
                .or_else(|| row.get::<Option<String>, _>("Expression").flatten())
                .unwrap_or_default();
            let non_unique: i32 = row.get(1).unwrap_or(1);
            let index_type: String = row.get(10).unwrap_or_else(|| "BTREE".to_string());
            let is_unique = non_unique == 0;
            let is_primary = key_name.to_uppercase() == "PRIMARY";

            index_map
                .entry(key_name.clone())
                .and_modify(|idx| idx.columns.push(column_name.clone()))
                .or_insert(IndexInfo {
                    name: key_name,
                    columns: vec![column_name],
                    index_type,
                    is_unique,
                    is_primary,
                });
        }

        let indexes: Vec<IndexInfo> = index_map.into_values().collect();
        Ok(indexes)
    }

    async fn list_foreign_keys(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        table: &str,
    ) -> DbResult<Vec<ForeignKeyInfo>> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let rows: Vec<Row> = conn
            .exec(
                "SELECT kcu.COLUMN_NAME, kcu.REFERENCED_TABLE_SCHEMA, kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME, kcu.CONSTRAINT_NAME, rc.UPDATE_RULE, rc.DELETE_RULE FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu LEFT JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS rc ON kcu.CONSTRAINT_NAME = rc.CONSTRAINT_NAME AND kcu.CONSTRAINT_SCHEMA = rc.CONSTRAINT_SCHEMA WHERE kcu.TABLE_SCHEMA = ? AND kcu.TABLE_NAME = ? AND kcu.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY kcu.CONSTRAINT_NAME, kcu.ORDINAL_POSITION",
                (db_name, table),
            )
            .await
            .map_err(mysql_error_to_db_error)?;

        let mut fk_map: std::collections::HashMap<String, ForeignKeyInfo> =
            std::collections::HashMap::new();

        for row in rows {
            let column_name: String = row.get_opt(0).and_then(|r| r.ok()).unwrap_or_default();
            let referenced_schema: Option<String> = row.get_opt(1).and_then(|r| r.ok()).flatten();
            let referenced_table: String = row.get_opt(2).and_then(|r| r.ok()).unwrap_or_default();
            let referenced_column: String = row.get_opt(3).and_then(|r| r.ok()).unwrap_or_default();
            let constraint_name: String = row.get_opt(4).and_then(|r| r.ok()).unwrap_or_default();
            let on_update: Option<String> = row.get_opt(5).and_then(|r| r.ok()).flatten();
            let on_delete: Option<String> = row.get_opt(6).and_then(|r| r.ok()).flatten();

            fk_map
                .entry(constraint_name.clone())
                .and_modify(|fk| {
                    fk.columns.push(column_name.clone());
                    fk.referenced_columns.push(referenced_column.clone());
                })
                .or_insert(ForeignKeyInfo {
                    constraint_name,
                    source_table: table.to_string(),
                    columns: vec![column_name],
                    referenced_schema,
                    referenced_table,
                    referenced_columns: vec![referenced_column],
                    on_update,
                    on_delete,
                });
        }

        let foreign_keys: Vec<ForeignKeyInfo> = fk_map.into_values().collect();
        Ok(foreign_keys)
    }

    async fn get_object_ddl(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        object_name: &str,
        object_type: &str,
    ) -> DbResult<String> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let sql = match object_type.to_uppercase().as_str() {
            "VIEW" => format!("SHOW CREATE VIEW `{}`.`{}`", db_name, object_name),
            "PROCEDURE" => format!("SHOW CREATE PROCEDURE `{}`.`{}`", db_name, object_name),
            "FUNCTION" => format!("SHOW CREATE FUNCTION `{}`.`{}`", db_name, object_name),
            "TRIGGER" => format!("SHOW CREATE TRIGGER `{}`.`{}`", db_name, object_name),
            _ => {
                return Err(DbError::UnsupportedOperation(format!(
                    "get_object_ddl not supported for type: {}",
                    object_type
                )))
            }
        };

        let row: Row = conn
            .query_first(&sql)
            .await
            .map_err(mysql_error_to_db_error)?
            .ok_or_else(|| DbError::DatabaseNotFound(object_name.to_string()))?;

        // SHOW CREATE VIEW puts DDL in column 1 (Create View), others use column 2
        let ddl: String = if object_type.to_uppercase() == "VIEW" {
            row.get_opt(1).and_then(|r| r.ok())
        } else {
            row.get_opt(2).and_then(|r| r.ok())
        }
        .ok_or_else(|| {
            DbError::DatabaseNotFound(format!("Could not get DDL for {}", object_name))
        })?;

        Ok(ddl)
    }

    async fn drop_object(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        object_name: &str,
        object_type: &str,
    ) -> DbResult<()> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let sql = match object_type.to_uppercase().as_str() {
            "TABLE" => format!(
                "DROP TABLE IF EXISTS `{}`.`{}`",
                db_name.replace('`', "``"),
                object_name.replace('`', "``")
            ),
            "VIEW" => format!("DROP VIEW IF EXISTS `{}`.`{}`", db_name, object_name),
            "PROCEDURE" => {
                format!("DROP PROCEDURE IF EXISTS `{}`.`{}`", db_name, object_name)
            }
            "FUNCTION" => {
                format!("DROP FUNCTION IF EXISTS `{}`.`{}`", db_name, object_name)
            }
            "TRIGGER" => {
                format!("DROP TRIGGER IF EXISTS `{}`.`{}`", db_name, object_name)
            }
            _ => {
                return Err(DbError::UnsupportedOperation(format!(
                    "drop_object not supported for type: {}",
                    object_type
                )))
            }
        };

        conn.query_drop(&sql)
            .await
            .map_err(mysql_error_to_db_error)?;

        Ok(())
    }

    async fn rename_object(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        object_name: &str,
        object_type: &str,
        new_name: &str,
    ) -> DbResult<()> {
        let mut conn = self.get_conn().await?;
        let db_name = database
            .or(schema)
            .or(self.config.database.as_deref())
            .ok_or_else(|| DbError::Configuration("No database specified".to_string()))?;

        let sql = match object_type.to_uppercase().as_str() {
            "TABLE" | "VIEW" => {
                format!(
                    "RENAME TABLE `{}`.`{}` TO `{}`.`{}`",
                    db_name, object_name, db_name, new_name
                )
            }
            _ => {
                return Err(DbError::UnsupportedOperation(format!(
                    "rename_object not supported for type: {}",
                    object_type
                )))
            }
        };

        conn.query_drop(&sql)
            .await
            .map_err(mysql_error_to_db_error)?;

        Ok(())
    }

    async fn list_sessions(&self, _database: Option<&str>) -> DbResult<Vec<serde_json::Value>> {
        let mut conn = self.get_conn().await?;

        let query = "SELECT id, user, host, db, command, time, state, info \
                     FROM information_schema.processlist";

        let rows: Vec<Row> = conn.query(query).await.map_err(mysql_error_to_db_error)?;

        let sessions = rows
            .into_iter()
            .map(|row| {
                let id: Option<u64> = row.get_opt(0).and_then(|r| r.ok()).flatten();
                let user: String = get_str(&row, 1);
                let host: String = get_str(&row, 2);
                let db: Option<String> = get_opt_str(&row, 3);
                let command: String = get_str(&row, 4);
                let time: Option<u64> = row.get_opt(5).and_then(|r| r.ok()).flatten();
                let state: Option<String> = get_opt_str(&row, 6);
                let info: Option<String> = get_opt_str(&row, 7);
                serde_json::json!({
                    "id": id,
                    "user": user,
                    "host": host,
                    "db": db,
                    "command": command,
                    "time_seconds": time,
                    "state": state,
                    "info": info,
                })
            })
            .collect();

        Ok(sessions)
    }

    async fn kill_session(&self, session_id: &str) -> DbResult<()> {
        let id: u64 = session_id.parse().map_err(|_| {
            DbError::InvalidQuery(format!(
                "Invalid session id '{}': MySQL session ids are numeric",
                session_id
            ))
        })?;

        let mut conn = self.get_conn().await?;

        conn.query_drop(format!("KILL {}", id))
            .await
            .map_err(mysql_error_to_db_error)?;

        Ok(())
    }

    async fn get_slow_queries(
        &self,
        _database: Option<&str>,
        limit: Option<u32>,
    ) -> DbResult<Vec<serde_json::Value>> {
        let limit = limit.unwrap_or(20);

        let mut conn = self.get_conn().await?;

        let query = format!(
            "SELECT id, user, host, db, time, state, info \
             FROM information_schema.processlist \
             WHERE time > 1 ORDER BY time DESC LIMIT {}",
            limit
        );

        let rows: Vec<Row> = conn.query(&query).await.map_err(mysql_error_to_db_error)?;

        let slow = rows
            .into_iter()
            .map(|row| {
                let id: Option<u64> = row.get_opt(0).and_then(|r| r.ok()).flatten();
                let user: String = get_str(&row, 1);
                let host: String = get_str(&row, 2);
                let db: Option<String> = get_opt_str(&row, 3);
                let time: Option<u64> = row.get_opt(4).and_then(|r| r.ok()).flatten();
                let state: Option<String> = get_opt_str(&row, 5);
                let info: Option<String> = get_opt_str(&row, 6);
                serde_json::json!({
                    "id": id,
                    "user": user,
                    "host": host,
                    "db": db,
                    "time_seconds": time,
                    "state": state,
                    "info": info,
                })
            })
            .collect();

        Ok(slow)
    }

    async fn grant_privilege(&self, privilege: &str, object: &str, grantee: &str) -> DbResult<()> {
        let privs = Self::validate_privilege(privilege)?;
        let obj = Self::quote_object(object)?;
        let user = Self::validate_user(grantee)?;
        let sql = format!("GRANT {} ON {} TO '{}'@'%'", privs, obj, user);

        let mut conn = self.get_conn().await?;

        conn.query_drop(&sql)
            .await
            .map_err(mysql_error_to_db_error)?;

        Ok(())
    }

    async fn revoke_privilege(&self, privilege: &str, object: &str, grantee: &str) -> DbResult<()> {
        let privs = Self::validate_privilege(privilege)?;
        let obj = Self::quote_object(object)?;
        let user = Self::validate_user(grantee)?;
        let sql = format!("REVOKE {} ON {} FROM '{}'@'%'", privs, obj, user);

        let mut conn = self.get_conn().await?;

        conn.query_drop(&sql)
            .await
            .map_err(mysql_error_to_db_error)?;

        Ok(())
    }

    fn get_pool(&self) -> Option<Arc<Self::Pool>> {
        self.pool.clone()
    }

    fn get_config(&self) -> &ConnectionConfig {
        &self.config
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::DatabaseType;

    #[test]
    fn lost_connections_are_not_reported_as_sql_errors() {
        let error = mysql_async::Error::Driver(mysql_async::DriverError::ConnectionClosed);
        assert!(matches!(
            mysql_error_to_db_error(error),
            DbError::Connection(_)
        ));
        let error = mysql_async::Error::Server(mysql_async::ServerError {
            code: 1064,
            message: "invalid SQL".into(),
            state: "42000".into(),
        });
        assert!(matches!(
            mysql_error_to_db_error(error),
            DbError::QueryExecution(_)
        ));
    }

    #[test]
    fn test_mysql_adapter_creation() {
        let config = ConnectionConfig::new(DatabaseType::MySQL, "localhost", 3306, "root")
            .with_database("testdb")
            .with_password("password");

        let adapter = MySQLAdapter::new(config);
        assert!(adapter.pool.is_none());
        assert_eq!(adapter.config.host, "localhost");
    }

    #[test]
    fn test_connection_opts_building() {
        let config = ConnectionConfig::new(DatabaseType::MySQL, "localhost", 3306, "root")
            .with_database("testdb")
            .with_password("password")
            .with_ssl_mode(SslMode::Require)
            .with_option("connect_timeout", "10");

        let adapter = MySQLAdapter::new(config);
        let _opts = adapter
            .build_connection_opts()
            .expect("Failed to build opts");

        // Verify the options were set correctly - just check that opts built successfully
    }

    #[test]
    fn test_ssl_mode_configuration() {
        let test_cases = vec![
            SslMode::Disable,
            SslMode::Prefer,
            SslMode::Require,
            SslMode::VerifyCA,
            SslMode::VerifyFull,
        ];

        for ssl_mode in test_cases {
            let config = ConnectionConfig::new(DatabaseType::MySQL, "localhost", 3306, "root")
                .with_ssl_mode(ssl_mode);

            let adapter = MySQLAdapter::new(config);
            // Should not panic when building opts with different SSL modes
            let _ = adapter.build_connection_opts();
        }
    }

    #[test]
    fn test_connection_opts_with_multiple_options() {
        let config = ConnectionConfig::new(DatabaseType::MySQL, "db.example.com", 3307, "admin")
            .with_database("production")
            .with_password("secure_pass")
            .with_ssl_mode(SslMode::VerifyFull)
            .with_option("connect_timeout", "20");

        let adapter = MySQLAdapter::new(config);
        let _opts = adapter
            .build_connection_opts()
            .expect("Failed to build opts");

        // Verify the options were set correctly - just check that opts built successfully
    }

    #[test]
    fn test_connection_opts_without_database() {
        let config = ConnectionConfig::new(DatabaseType::MySQL, "localhost", 3306, "root")
            .with_password("password");

        let adapter = MySQLAdapter::new(config);
        let _opts = adapter
            .build_connection_opts()
            .expect("Failed to build opts");

        // Verify opts build successfully even without database
    }

    #[test]
    fn test_connection_opts_without_password() {
        let config = ConnectionConfig::new(DatabaseType::MySQL, "localhost", 3306, "root")
            .with_database("testdb");

        let adapter = MySQLAdapter::new(config);
        let _opts = adapter
            .build_connection_opts()
            .expect("Failed to build opts");

        // Verify opts build successfully even without password
    }

    #[test]
    fn test_get_config() {
        let config = ConnectionConfig::new(DatabaseType::MySQL, "localhost", 3306, "root")
            .with_database("testdb");

        let adapter = MySQLAdapter::new(config.clone());
        let retrieved_config = adapter.get_config();

        assert_eq!(retrieved_config.host, config.host);
        assert_eq!(retrieved_config.port, config.port);
        assert_eq!(retrieved_config.username, config.username);
        assert_eq!(retrieved_config.database, config.database);
    }

    #[test]
    fn test_pool_initially_none() {
        let config = ConnectionConfig::new(DatabaseType::MySQL, "localhost", 3306, "root");
        let adapter = MySQLAdapter::new(config);

        assert!(adapter.get_pool().is_none());
    }

    #[test]
    fn test_auto_increment_detection_from_extra_field() {
        let test_cases = vec![
            ("auto_increment", true),
            ("AUTO_INCREMENT", true),
            ("Auto_Increment", true),
            ("auto_increment,persistent", true),
            ("DEFAULT_GENERATED auto_increment", true),
            ("", false),
            ("DEFAULT_GENERATED", false),
            ("on update current_timestamp", false),
            ("VIRTUAL", false),
            ("STORED", false),
        ];

        for (extra, expected) in test_cases {
            let is_auto_increment = extra.to_uppercase().contains("AUTO_INCREMENT");
            assert_eq!(is_auto_increment, expected, "Failed for extra='{}'", extra);
        }
    }

    #[test]
    fn test_primary_key_detection_from_column_key() {
        let test_cases = vec![
            ("PRI", true),
            ("pri", true),
            ("Pri", true),
            ("UNI", false),
            ("MUL", false),
            ("", false),
        ];

        for (column_key, expected) in test_cases {
            let is_primary_key = column_key.to_uppercase().contains("PRI");
            assert_eq!(
                is_primary_key, expected,
                "Failed for column_key='{}'",
                column_key
            );
        }
    }
}
