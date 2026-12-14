//! Maps saved SSH settings to the shared route and tunnel runtime.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, OnceLock},
    time::Duration,
};

use data_studio_agent::net::{
    auth::{Credentials, StoredAuth},
    forward::{DynamicProtocol, ForwardSpec},
    known_hosts::KnownHosts,
    route::{AuthScope, Endpoint, HostPort, ProxyHop, Route},
    ssh::SshChain,
};

use super::config::{
    default_connect_timeout_secs, SshConnectionConfig, SshProfile, SshTunnelConfig,
    TransportLayerConfig,
};
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

pub use data_studio_agent::net::pool::TunnelPool as TunnelManager;

static STORE_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init_store_dir(path: &Path) {
    let _ = STORE_DIR.set(path.to_owned());
}

pub fn known_hosts() -> Result<KnownHosts, String> {
    let dir = STORE_DIR
        .get()
        .ok_or("SSH host trust store is unavailable")?;
    Ok(KnownHosts::with_legacy(
        dir.join("known_hosts"),
        dir.join("ssh_known_hosts.json"),
    ))
}

fn endpoint(config: &SshTunnelConfig) -> Endpoint {
    let timeout = if config.connect_timeout_secs == 0 {
        default_connect_timeout_secs()
    } else {
        config.connect_timeout_secs
    };
    Endpoint {
        address: HostPort::new(&config.host, config.port),
        username: config.username.clone(),
        auth_method: config.auth_method.clone(),
        auth_scope: AuthScope::from_config((
            &config.password,
            &config.key_path,
            &config.key_passphrase,
            &config.ssh_agent_sock_path,
        )),
        timeout: Duration::from_secs(timeout),
        keepalive: Duration::from_secs(config.keepalive_interval_secs),
        verify_host_key: true,
    }
}

fn credentials(config: &SshTunnelConfig) -> Credentials {
    match config.auth_method.as_str() {
        "" | "none" => Credentials::None,
        "password" => Credentials::Password(config.password.clone().into()),
        "key" | "privateKey" => Credentials::KeyFile {
            path: data_studio_agent::net::ssh_config::expand_home(&config.key_path),
            passphrase: (!config.key_passphrase.is_empty())
                .then(|| config.key_passphrase.clone().into()),
        },
        "agent" => Credentials::Agent {
            socket: config.ssh_agent_sock_path.clone(),
        },
        other => Credentials::Unknown(other.to_owned()),
    }
}

fn route(configs: &[SshTunnelConfig]) -> (Route, StoredAuth) {
    let route = Route {
        proxy: configs
            .first()
            .and_then(|c| c.use_system_proxy.then_some(ProxyHop::System)),
        hops: configs.iter().map(endpoint).collect(),
    };
    (route, StoredAuth(configs.iter().map(credentials).collect()))
}

pub fn dynamic_forward(layers: &[TransportLayerConfig], supports_proxy: bool) -> bool {
    supports_proxy
        && layers
            .iter()
            .rfind(|layer| layer.enabled())
            .is_some_and(|layer| {
                let TransportLayerConfig::Ssh(config) = layer;
                !config.expose_lan
            })
}

pub async fn start_transport_layers(
    owner: &str,
    layers: &[TransportLayerConfig],
    remote_host: &str,
    remote_port: u16,
    tunnels: &TunnelManager,
    force_port_forward: bool,
) -> Result<Option<u16>, String> {
    let configs: Vec<_> = layers
        .iter()
        .filter(|layer| layer.enabled())
        .map(|layer| {
            let TransportLayerConfig::Ssh(config) = layer;
            super::resolve_ssh_tunnel_config(config)
        })
        .collect();
    let Some(last) = configs.last() else {
        tunnels.release(owner);
        return Ok(None);
    };

    let target = HostPort::new(remote_host, remote_port);
    let listen = (
        if last.expose_lan {
            [0, 0, 0, 0]
        } else {
            [127, 0, 0, 1]
        },
        0,
    )
        .into();
    let forward = if dynamic_forward(layers, !force_port_forward) {
        ForwardSpec::Dynamic {
            listen,
            protocol: DynamicProtocol::Both,
        }
    } else {
        ForwardSpec::Local {
            listen,
            target: target.clone(),
        }
    };
    let (route, auth) = route(&configs);
    tunnels
        .start(
            owner,
            route,
            target,
            forward,
            Arc::new(known_hosts()?),
            Arc::new(auth),
        )
        .await
        .map(Some)
        .map_err(|e| e.to_string())
}

pub async fn test_route(layers: Vec<SshTunnelConfig>) -> Result<(), String> {
    let configs: Vec<_> = layers
        .iter()
        .map(super::resolve_ssh_tunnel_config)
        .collect();
    let (route, auth) = route(&configs);
    let chain = SshChain::connect(&route, Arc::new(known_hosts()?), &auth, None)
        .await
        .map_err(|e| e.to_string())?;
    chain.disconnect().await;
    Ok(())
}

pub fn saved_layers<R: Runtime>(
    app: &AppHandle<R>,
    config: SshConnectionConfig,
) -> Result<Vec<TransportLayerConfig>, String> {
    if !config.enabled {
        return Ok(Vec::new());
    }
    let mut layers = if config.profile_ids.is_empty() {
        config
            .inline
            .into_iter()
            .filter(|inline| !inline.host.trim().is_empty())
            .map(TransportLayerConfig::Ssh)
            .collect()
    } else {
        let store = app
            .store(".store.dat")
            .map_err(|e| format!("Failed to open profiles: {e}"))?;
        let profiles = store
            .get("sshProfiles")
            .and_then(|value| value.as_array().cloned())
            .unwrap_or_default();
        config
            .profile_ids
            .iter()
            .map(|id| {
                let profile = profiles
                    .iter()
                    .find(|profile| profile.get("id").and_then(|v| v.as_str()) == Some(id))
                    .ok_or_else(|| format!("SSH profile '{id}' not found"))?;
                let profile: SshProfile = serde_json::from_value(profile.clone())
                    .map_err(|e| format!("Invalid SSH profile '{id}': {e}"))?;
                Ok(TransportLayerConfig::Ssh(profile.to_tunnel_config()))
            })
            .collect::<Result<Vec<_>, String>>()?
    };
    if let Some(TransportLayerConfig::Ssh(first)) = layers.first_mut() {
        first.use_system_proxy |= config.use_system_proxy;
    }
    Ok(layers)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh::commands::{ssh_host_fingerprint, unpin_ssh_host};
    use data_studio_agent::net::{
        known_hosts::HostKeyVerifier,
        russh::{
            keys::{key::safe_rng, Algorithm, HashAlg, PrivateKey},
            server::{self, Auth, Server},
            Channel, ChannelOpenFailure,
        },
    };
    use serde_json::json;
    use std::net::SocketAddr;
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::{TcpListener, TcpStream},
        task::JoinHandle,
        time::timeout,
    };

    const LOOPBACK: &str = "127.0.0.1";
    const DB_HOST: &str = "db.example.test";

    fn config(host: &str) -> SshTunnelConfig {
        serde_json::from_value(json!({"host": host, "username": "test-user"})).unwrap()
    }

    fn init_test_trust_dir() -> &'static Path {
        use std::sync::LazyLock;
        static TRUST_DIR: LazyLock<tempfile::TempDir> = LazyLock::new(|| {
            let dir = tempfile::tempdir().unwrap();
            init_store_dir(dir.path());
            dir
        });
        TRUST_DIR.path()
    }

    #[derive(Clone)]
    struct ForwardingServer {
        password: &'static str,
        target_host: &'static str,
        target_addr: SocketAddr,
    }

    impl Server for ForwardingServer {
        type Handler = Self;

        fn new_client(&mut self, _: Option<SocketAddr>) -> Self {
            self.clone()
        }
    }

    impl server::Handler for ForwardingServer {
        type Error = data_studio_agent::net::russh::Error;

        async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
            Ok(if user == "test-user" && password == self.password {
                Auth::Accept
            } else {
                Auth::reject()
            })
        }

        async fn channel_open_direct_tcpip(
            &mut self,
            channel: Channel<server::Msg>,
            host: &str,
            port: u32,
            _: &str,
            _: u32,
            reply: server::ChannelOpenHandle,
            _: &mut server::Session,
        ) -> Result<(), Self::Error> {
            if host != self.target_host || port != u32::from(self.target_addr.port()) {
                reply
                    .reject(ChannelOpenFailure::AdministrativelyProhibited)
                    .await;
                return Ok(());
            }
            let mut stream = TcpStream::connect(self.target_addr).await?;
            reply.accept().await;
            tokio::spawn(async move {
                let _ =
                    tokio::io::copy_bidirectional(&mut stream, &mut channel.into_stream()).await;
            });
            Ok(())
        }
    }

    struct SshServer {
        address: SocketAddr,
        fingerprint: String,
        task: JoinHandle<()>,
    }

    impl SshServer {
        async fn start(
            password: &'static str,
            target_host: &'static str,
            target_addr: SocketAddr,
        ) -> Self {
            let listener = TcpListener::bind((LOOPBACK, 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let key = PrivateKey::random(&mut safe_rng(), Algorithm::Ed25519).unwrap();
            let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
            let config = Arc::new(server::Config {
                keys: vec![key],
                auth_rejection_time: Duration::ZERO,
                ..Default::default()
            });
            let task = tokio::spawn(async move {
                ForwardingServer {
                    password,
                    target_host,
                    target_addr,
                }
                .run_on_socket(config, &listener)
                .await
                .unwrap();
            });
            Self {
                address,
                fingerprint,
                task,
            }
        }

        fn profile(&self, id: &str, password: &str) -> serde_json::Value {
            json!({
                "id": id,
                "host": LOOPBACK,
                "port": self.address.port(),
                "username": "test-user",
                "authMethod": "password",
                "password": password,
                "connectTimeoutSecs": 3,
                "exposeLan": false,
            })
        }

        fn fingerprint(&self) -> Option<String> {
            ssh_host_fingerprint(LOOPBACK.into(), self.address.port()).unwrap()
        }
    }

    impl Drop for SshServer {
        fn drop(&mut self) {
            self.task.abort();
        }
    }

    #[test]
    fn route_keeps_hop_order_and_credentials_and_only_uses_the_first_hops_proxy() {
        let first = SshTunnelConfig {
            auth_method: "privateKey".into(),
            key_path: "test-key".into(),
            key_passphrase: "fixture-passphrase".into(),
            connect_timeout_secs: 0,
            verify_host_key: false,
            ..config("first.example.test")
        };
        let second = SshTunnelConfig {
            auth_method: "agent".into(),
            ssh_agent_sock_path: "test-agent".into(),
            use_system_proxy: true,
            keepalive_interval_secs: 42,
            ..config("second.example.test")
        };
        let (mapped, auth) = route(&[first.clone(), second.clone()]);
        assert!(mapped.proxy.is_none());
        assert_eq!(mapped.hops[0].address.host, first.host);
        assert_eq!(mapped.hops[1].address.host, second.host);
        assert_eq!(
            mapped.hops[0].timeout,
            Duration::from_secs(default_connect_timeout_secs())
        );
        assert!(mapped.hops.iter().all(|hop| hop.verify_host_key));
        assert_eq!(mapped.hops[1].keepalive, Duration::from_secs(42));
        assert!(matches!(
            &auth.0[..],
            [
                Credentials::KeyFile { path, passphrase: Some(passphrase) },
                Credentials::Agent { socket }
            ] if path == Path::new("test-key")
                && passphrase.as_str() == "fixture-passphrase"
                && socket == "test-agent"
        ));
        let first = SshTunnelConfig {
            use_system_proxy: true,
            ..first
        };
        assert!(matches!(
            route(&[first, second]).0.proxy,
            Some(ProxyHop::System)
        ));
    }

    #[tokio::test]
    async fn two_hop_saved_route_enforces_tofu_forwards_tcp_and_transfers_ownership() {
        timeout(Duration::from_secs(20), async {
            let _ = init_test_trust_dir();

            let echo_listener = TcpListener::bind((LOOPBACK, 0)).await.unwrap();
            let echo_addr = echo_listener.local_addr().unwrap();
            let echo_task = tokio::spawn(async move {
                while let Ok((mut socket, _)) = echo_listener.accept().await {
                    tokio::spawn(async move {
                        let mut buf = [0u8; 64];
                        if let Ok(n) = socket.read(&mut buf).await {
                            let _ = socket.write_all(&buf[..n]).await;
                        }
                    });
                }
            });

            let second = SshServer::start("second secret", DB_HOST, echo_addr).await;
            let first = SshServer::start("first secret", LOOPBACK, second.address).await;
            let mut context = mock_context(noop_assets());
            context.config_mut().identifier = format!("com.sqlkit.test.{}", uuid::Uuid::new_v4());
            let app = mock_builder()
                .plugin(tauri_plugin_store::Builder::default().build())
                .build(context)
                .unwrap();
            let store = app
                .store_builder(".store.dat")
                .disable_auto_save()
                .build()
                .unwrap();
            // Store order differs from route order; only hop 1 can dial hop 2.
            store.set(
                "sshProfiles",
                json!([
                    second.profile("target", "second secret"),
                    first.profile("jump", "first secret"),
                ]),
            );

            let route_cfg = SshConnectionConfig::decode(json!({
                "enabled": true,
                "profileIds": ["jump", "target"],
            }))
            .unwrap();
            let layers = saved_layers(app.handle(), route_cfg).unwrap();
            let configs: Vec<SshTunnelConfig> = layers
                .iter()
                .map(|TransportLayerConfig::Ssh(cfg)| cfg.clone())
                .collect();

            assert_eq!(first.fingerprint(), None);
            assert_eq!(second.fingerprint(), None);
            test_route(configs.clone()).await.unwrap();
            assert_eq!(
                first.fingerprint().as_deref(),
                Some(first.fingerprint.as_str())
            );
            assert_eq!(
                second.fingerprint().as_deref(),
                Some(second.fingerprint.as_str())
            );

            // Replace hop 2 pin with a mismatched key and verify TOFU rejects it.
            unpin_ssh_host(LOOPBACK.into(), second.address.port()).unwrap();
            assert_eq!(second.fingerprint(), None);
            let wrong_key = PrivateKey::random(&mut safe_rng(), Algorithm::Ed25519).unwrap();
            known_hosts()
                .unwrap()
                .verify(
                    &HostPort::new(LOOPBACK, second.address.port()),
                    wrong_key.public_key(),
                )
                .unwrap();
            let err = test_route(configs.clone())
                .await
                .expect_err("mismatched host key must fail");
            assert!(err.contains("HOST_KEY_CHANGED"), "{err}");

            // Unpin and relearn on next connect.
            unpin_ssh_host(LOOPBACK.into(), second.address.port()).unwrap();
            test_route(configs).await.unwrap();
            assert_eq!(
                second.fingerprint().as_deref(),
                Some(second.fingerprint.as_str())
            );

            // Managed local forward + provisional owner transfer + release cleanup.
            let tunnels = TunnelManager::new();
            let local_port = start_transport_layers(
                "pending-1",
                &layers,
                DB_HOST,
                echo_addr.port(),
                &tunnels,
                true,
            )
            .await
            .unwrap()
            .expect("local forward port");
            let mut stream = TcpStream::connect((LOOPBACK, local_port)).await.unwrap();
            stream.write_all(b"sqlkit-ssh-ok").await.unwrap();
            let mut reply = [0u8; 13];
            stream.read_exact(&mut reply).await.unwrap();
            assert_eq!(&reply, b"sqlkit-ssh-ok");

            tunnels.transfer_owner("pending-1", "conn-1");
            tunnels.release("pending-1");
            assert_eq!(tunnels.local_port("conn-1"), Some(local_port));

            tunnels.release("conn-1");
            for _ in 0..20 {
                if TcpStream::connect((LOOPBACK, local_port)).await.is_err() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            assert!(TcpStream::connect((LOOPBACK, local_port)).await.is_err());

            echo_task.abort();
        })
        .await
        .expect("two-hop SQLKit SSH test timed out");
    }
}
