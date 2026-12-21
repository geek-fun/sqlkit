use super::{Column, Config, Engine, Failure, Reply, ResultSet};
use futures::TryStreamExt;
use mysql_async::{prelude::Queryable, Conn, Opts, OptsBuilder, SslOpts, Value};
use rustls::{ClientConfig, RootCertStore};
use tokio_postgres::{config::SslMode, SimpleQueryMessage};
use tokio_postgres_rustls::MakeRustlsConnect;
use tokio_util::sync::CancellationToken;

pub(super) async fn read(cfg: &Config, sql: &str, cancel: &CancellationToken) -> Reply {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let mut roots = RootCertStore::empty();
    if let Some(pem) = &cfg.ca {
        for cert in rustls_pemfile::certs(&mut pem.as_bytes()) {
            roots
                .add(cert.map_err(|_| "invalid")?)
                .map_err(|_| "invalid")?;
        }
        if roots.is_empty() {
            return Err("invalid");
        }
    } else {
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    }
    match cfg.engine {
        Engine::Postgresql => postgres(cfg, sql, cancel, roots).await,
        Engine::Mysql => mysql(cfg, sql, cancel).await,
    }
}

fn postgres_failure(error: tokio_postgres::Error) -> Failure {
    if error.as_db_error().is_some() {
        "queryError"
    } else {
        "lost"
    }
}

fn mysql_failure(error: mysql_async::Error) -> Failure {
    if error.is_fatal() {
        "lost"
    } else {
        "queryError"
    }
}

async fn postgres(
    cfg: &Config,
    sql: &str,
    cancel: &CancellationToken,
    roots: RootCertStore,
) -> Reply {
    let tls = MakeRustlsConnect::new(
        ClientConfig::builder()
            .with_root_certificates(roots)
            .with_no_client_auth(),
    );
    let mut config = tokio_postgres::Config::new();
    config
        .host(&cfg.host)
        .port(cfg.port)
        .user(&cfg.username)
        .password(&cfg.password)
        .dbname(&cfg.database)
        .ssl_mode(SslMode::Require);
    let (client, connection) = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("cancelled"),
        result = config.connect(tls.clone()) => result.map_err(|_| "failed")?
    };
    let task = tokio::spawn(connection);
    let execute = async {
        let limit_ms = cfg.timeout * 1000 + 500;
        let transaction = format!(
            "BEGIN READ ONLY; SET LOCAL statement_timeout = {limit_ms}; SET LOCAL standard_conforming_strings = on"
        );
        client
            .batch_execute(&transaction)
            .await
            .map_err(postgres_failure)?;
        let prepared = client.prepare(sql).await.map_err(postgres_failure)?;
        let columns = prepared
            .columns()
            .iter()
            .map(|col| Column {
                name: col.name().into(),
                kind: col.type_().name().into(),
            })
            .collect();
        let mut result = ResultSet {
            columns,
            ..Default::default()
        };
        let stream = client
            .simple_query_raw(sql)
            .await
            .map_err(postgres_failure)?;
        futures::pin_mut!(stream);
        while let Some(msg) = stream.try_next().await.map_err(postgres_failure)? {
            if let SimpleQueryMessage::Row(row) = msg {
                let values = (0..row.len())
                    .map(|i| row.get(i).map(String::from))
                    .collect();
                if !result.append(values)? {
                    break;
                }
            }
        }
        Ok(result)
    };
    let reply = tokio::select! {
        biased;
        _ = cancel.cancelled() => {
            let _ = client.cancel_token().cancel_query(tls).await;
            Err("cancelled")
        }
        result = execute => result
    };
    task.abort();
    reply
}

// Text protocol keeps integers, exact decimals and temporal values out of f64.
fn text(value: Option<&Value>) -> Result<Option<String>, Failure> {
    match value {
        Some(Value::NULL) => Ok(None),
        Some(Value::Bytes(bytes)) => Ok(Some(
            std::str::from_utf8(bytes)
                .map(String::from)
                .unwrap_or_else(|_| format!("0x{}", hex::encode(bytes))),
        )),
        _ => Err("queryError"),
    }
}

async fn mysql(cfg: &Config, sql: &str, cancel: &CancellationToken) -> Reply {
    let mut ssl = SslOpts::default();
    if let Some(ca) = &cfg.ca {
        ssl = ssl
            .with_disable_built_in_roots(true)
            .with_root_certs(vec![ca.as_bytes().to_vec().into()]);
    }
    let opts = Opts::from(
        OptsBuilder::default()
            .ip_or_hostname(&cfg.host)
            .tcp_port(cfg.port)
            .user(Some(&cfg.username))
            .pass(Some(&cfg.password))
            .db_name(Some(&cfg.database))
            .prefer_socket(false)
            .ssl_opts(Some(ssl)),
    );
    let mut client = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("cancelled"),
        result = Conn::new(opts.clone()) => result.map_err(|_| "failed")?
    };
    let id = client.id();
    let execute = async {
        client
            .query_drop(format!(
                "SET SESSION MAX_EXECUTION_TIME = {}",
                cfg.timeout * 1000 + 500
            ))
            .await
            .map_err(|_| "failed")?;
        client
            .query_drop("START TRANSACTION READ ONLY")
            .await
            .map_err(|_| "failed")?;
        let mut stream = client.query_iter(sql).await.map_err(mysql_failure)?;
        let columns = stream
            .columns_ref()
            .iter()
            .map(|col| Column {
                name: col.name_str().into_owned(),
                kind: format!("{:?}", col.column_type()).replace("MYSQL_TYPE_", ""),
            })
            .collect();
        let mut result = ResultSet {
            columns,
            ..Default::default()
        };
        while let Some(row) = stream.next().await.map_err(mysql_failure)? {
            let values = (0..row.len())
                .map(|i| text(row.as_ref(i)))
                .collect::<Result<Vec<_>, _>>()?;
            if !result.append(values)? {
                break;
            }
        }
        Ok(result)
    };
    tokio::select! {
        biased;
        _ = cancel.cancelled() => {
            if let Ok(mut control) = Conn::new(opts).await {
                let _ = control.query_drop(format!("KILL QUERY {id}")).await;
            }
            Err("cancelled")
        }
        result = execute => result
    }
}
