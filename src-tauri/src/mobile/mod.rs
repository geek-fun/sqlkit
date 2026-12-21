mod guard;
mod transport;

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tokio::time::{sleep, timeout};
use tokio_util::sync::CancellationToken;

type Failure = &'static str;
type Reply = Result<ResultSet, Failure>;

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Engine {
    Postgresql,
    Mysql,
}

#[derive(Deserialize)]
pub struct Config {
    engine: Engine,
    host: String,
    port: u16,
    username: String,
    password: String,
    database: String,
    ca: Option<String>,
    timeout: u64,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Action {
    Probe,
    Databases,
    Schemas,
    Tables { schema: String },
    Columns { schema: String, table: String },
    Query { sql: String },
}

impl Config {
    fn sql(&self, action: Action) -> Result<String, Failure> {
        if self.host.is_empty()
            || self.host.contains(['/', '\\', '\0'])
            || self.port == 0
            || self.username.is_empty()
            || self.database.is_empty()
            || !(1..=60).contains(&self.timeout)
            || self
                .ca
                .as_ref()
                .is_some_and(|pem| pem.len() > 262144 || pem.contains("PRIVATE KEY"))
        {
            return Err("invalid");
        }
        let pg = self.engine == Engine::Postgresql;
        let literal = |text: &str| {
            if text.contains(['\\', '\0']) || text.len() > 256 || text.is_empty() {
                Err("invalid")
            } else {
                Ok(format!("'{}'", text.replace('\'', "''")))
            }
        };
        let check_schema = |name: &str| {
            if !pg && self.database != name {
                return Err("invalid");
            }
            literal(name)
        };
        Ok(match action {
            Action::Probe => "SELECT 1".into(),
            Action::Databases if pg => "SELECT datname FROM pg_catalog.pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, 'CONNECT') ORDER BY datname".into(),
            Action::Databases => "SELECT schema_name FROM information_schema.schemata ORDER BY schema_name".into(),
            Action::Schemas if pg => "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT LIKE 'pg_%' AND schema_name <> 'information_schema' ORDER BY schema_name".into(),
            Action::Schemas => "SELECT DATABASE()".into(),
            Action::Tables {schema} => format!("SELECT table_name FROM information_schema.tables WHERE table_schema = {} ORDER BY table_name",check_schema(&schema)?),
            Action::Columns {schema,table} => format!("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = {} AND table_name = {} ORDER BY ordinal_position",check_schema(&schema)?,literal(&table)?),
            Action::Query {sql} => guard::select(self.engine,&self.database,&sql).ok_or("unsafeSql")?,
        })
    }
}

#[derive(Serialize)]
struct Column {
    name: String,
    kind: String,
}

#[derive(Serialize, Default)]
pub struct ResultSet {
    columns: Vec<Column>,
    rows: Vec<Vec<Option<String>>>,
    truncated: bool,
    #[serde(skip)]
    bytes: usize,
}
impl ResultSet {
    fn append(&mut self, row: Vec<Option<String>>) -> Result<bool, Failure> {
        self.bytes += row
            .iter()
            .map(|v| v.as_ref().map_or(4, |s| s.len() + 2))
            .sum::<usize>();
        if self.rows.len() >= 1000 || self.bytes > 4194304 {
            if self.rows.is_empty() {
                return Err("tooLarge");
            }
            self.truncated = true;
            return Ok(false);
        }
        self.rows.push(row);
        Ok(true)
    }
}

#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, CancellationToken>>);

impl Requests {
    pub fn cancel(&self, id: &str) {
        if let Some(token) = self.0.lock().unwrap().get(id) {
            token.cancel();
        }
    }

    pub async fn run(&self, id: String, config: Config, action: Action) -> Reply {
        let sql = config.sql(action)?;
        let cancel = CancellationToken::new();
        {
            let mut jobs = self.0.lock().unwrap();
            if jobs.contains_key(&id) || jobs.len() >= 12 {
                return Err("busy");
            }
            jobs.insert(id.clone(), cancel.clone());
        }
        let interrupt = CancellationToken::new();
        let request = transport::read(&config, &sql, &interrupt);
        tokio::pin!(request);
        let result = tokio::select! {
            biased;
            _ = cancel.cancelled() => Err("cancelled"),
            _ = sleep(Duration::from_secs(config.timeout)) => Err("timeout"),
            response = &mut request => {
                self.0.lock().unwrap().remove(&id);
                return response;
            }
        };
        interrupt.cancel();
        // Keep the original connection alive during server-side cancellation.
        let _ = timeout(Duration::from_secs(2), request).await;
        self.0.lock().unwrap().remove(&id);
        result
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn mobile_read(
    id: String,
    config: Config,
    action: Action,
    state: tauri::State<'_, Requests>,
) -> Result<ResultSet, String> {
    state.run(id, config, action).await.map_err(String::from)
}

#[cfg(mobile)]
#[tauri::command]
pub fn mobile_cancel(id: String, state: tauri::State<'_, Requests>) {
    state.cancel(&id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> Config {
        Config {
            engine: Engine::Mysql,
            host: "127.0.0.1".into(),
            port: 3306,
            username: "reader".into(),
            password: String::new(),
            database: "demo".into(),
            ca: None,
            timeout: 2,
        }
    }

    #[tokio::test]
    async fn invalid_requests_fail_before_connecting() {
        let requests = Requests::default();
        let action = Action::Query {
            sql: "SELECT 1; DROP TABLE demo".into(),
        };
        let reply = requests.run("a".into(), config(), action).await;
        assert!(matches!(reply, Err("unsafeSql")));
        let action = Action::Tables {
            schema: "other".into(),
        };
        assert!(matches!(
            requests.run("b".into(), config(), action).await,
            Err("invalid")
        ));
        let invalid = Config {
            ca: Some("not a certificate".into()),
            ..config()
        };
        assert!(matches!(
            requests.run("c".into(), invalid, Action::Probe).await,
            Err("invalid")
        ));
        assert!(requests.0.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn cancellation_interrupts_handshake_and_does_not_replay() {
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cfg = Config {
            port: socket.local_addr().unwrap().port(),
            ..config()
        };
        let requests = Requests::default();
        let read = requests.run("first".into(), cfg, Action::Probe);
        let interrupt = async {
            let (_stream, _) = timeout(Duration::from_secs(3), socket.accept())
                .await
                .unwrap()
                .unwrap();
            assert!(matches!(
                requests.run("first".into(), config(), Action::Probe).await,
                Err("busy")
            ));
            requests.cancel("first");
            tokio::time::sleep(Duration::from_millis(20)).await;
        };
        let (reply, ()) = tokio::join!(read, interrupt);
        assert!(matches!(reply, Err("cancelled")));
        assert!(requests.0.lock().unwrap().is_empty());
        assert!(timeout(Duration::from_millis(30), socket.accept())
            .await
            .is_err());
    }

    #[test]
    fn limits_do_not_split_a_row_or_convert_null_to_text() {
        let mut data = ResultSet::default();
        let row = vec![Some(String::new()), None, Some("9007199254740993".into())];
        for _ in 0..1000 {
            assert!(data.append(row.clone()).unwrap());
        }
        assert!(!data.append(row.clone()).unwrap());
        assert!(data.truncated);
        assert_eq!(data.rows.len(), 1000);
        assert_eq!(data.rows[999], row);
        let mut too_large = ResultSet::default();
        assert_eq!(
            too_large.append(vec![Some("x".repeat(4194304))]),
            Err("tooLarge")
        );
    }

    #[test]
    fn catalog_values_are_scoped_and_escaped() {
        let cfg = config();
        let query = cfg
            .sql(Action::Columns {
                schema: "demo".into(),
                table: "user's".into(),
            })
            .unwrap();
        assert!(query.contains("table_schema = 'demo' AND table_name = 'user''s'"));
        assert!(cfg
            .sql(Action::Tables {
                schema: "not_demo".into()
            })
            .is_err());
    }
}
