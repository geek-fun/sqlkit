//! Maps saved SSH settings to the shared route and tunnel runtime.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, OnceLock},
    time::Duration,
};

use async_trait::async_trait;
use data_studio_agent::net::{
    auth::{AuthProvider, Credentials, StoredAuth},
    forward::{DynamicProtocol, ForwardSpec},
    known_hosts::KnownHosts,
    route::{AuthScope, Endpoint, HostPort, ProxyHop, Route},
    russh::{
        client::Handle,
        keys::agent::{client::AgentClient, AgentIdentity},
    },
    ssh::{SshChain, SshHandler},
    NetError,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WindowsAgentOrder {
    ExplicitPipe,
    PageantThenOpenSsh,
    OpenSshThenPageant,
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn windows_agent_order(socket: &str, ssh_auth_sock: Option<&std::ffi::OsStr>) -> WindowsAgentOrder {
    if !socket.is_empty() {
        WindowsAgentOrder::ExplicitPipe
    } else if ssh_auth_sock.is_some_and(|value| !value.is_empty()) {
        WindowsAgentOrder::OpenSshThenPageant
    } else {
        WindowsAgentOrder::PageantThenOpenSsh
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
async fn authenticate_with_agent_client(
    mut agent: AgentClient<
        impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
    >,
    session: &mut Handle<SshHandler>,
    username: &str,
) -> Result<(), String> {
    let identities = agent
        .request_identities()
        .await
        .map_err(|e| format!("SSH agent request failed: {e}"))?;
    if identities.is_empty() {
        return Err("SSH agent has no identities".to_string());
    }
    let hash_alg = session
        .best_supported_rsa_hash()
        .await
        .ok()
        .flatten()
        .flatten();
    for identity in &identities {
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => {
                session
                    .authenticate_publickey_with(username, key.clone(), hash_alg, &mut agent)
                    .await
            }
            AgentIdentity::Certificate { certificate, .. } => {
                session
                    .authenticate_certificate_with(
                        username,
                        certificate.clone(),
                        hash_alg,
                        &mut agent,
                    )
                    .await
            }
        };
        match result {
            Ok(auth_res) if auth_res.success() => return Ok(()),
            Ok(_) => continue,
            Err(e) => {
                log::debug!("SSH agent (Pageant) identity auth failed: {e}");
                continue;
            }
        }
    }
    Err("No SSH agent identity was accepted".to_string())
}

#[cfg(windows)]
async fn authenticate_with_pageant(
    session: &mut Handle<SshHandler>,
    username: &str,
    limit: Duration,
) -> Result<(), String> {
    tokio::time::timeout(limit, async {
        let agent = AgentClient::connect_pageant()
            .await
            .map_err(|e| format!("unavailable: {e}"))?;
        authenticate_with_agent_client(agent, session, username).await
    })
    .await
    .map_err(|_| "SSH agent auth timed out".to_string())?
}

#[cfg(windows)]
async fn authenticate_with_named_pipe(
    pipe: &std::ffi::OsStr,
    session: &mut Handle<SshHandler>,
    username: &str,
    limit: Duration,
) -> Result<(), String> {
    tokio::time::timeout(limit, async {
        let agent = AgentClient::connect_named_pipe(pipe)
            .await
            .map_err(|e| format!("unavailable: {e}"))?;
        authenticate_with_agent_client(agent, session, username).await
    })
    .await
    .map_err(|_| "SSH agent auth timed out".to_string())?
}

struct TransportAuth {
    stored: StoredAuth,
    #[cfg(windows)]
    agent_sockets: Vec<Option<String>>,
}

#[async_trait]
impl AuthProvider for TransportAuth {
    async fn authenticate(
        &self,
        index: usize,
        endpoint: &Endpoint,
        session: &mut Handle<SshHandler>,
    ) -> Result<(), NetError> {
        #[cfg(windows)]
        if let Some(Some(socket)) = self.agent_sockets.get(index) {
            let env_sock = std::env::var_os("SSH_AUTH_SOCK");
            let order = windows_agent_order(socket, env_sock.as_deref());
            if order != WindowsAgentOrder::ExplicitPipe {
                let none_ok = tokio::time::timeout(
                    endpoint.timeout,
                    session.authenticate_none(&endpoint.username),
                )
                .await
                .map_err(|_| NetError::Authentication("SSH authentication timed out".into()))?
                .map_err(|e| NetError::Authentication(format!("SSH auth probe failed: {e}")))?
                .success();
                if none_ok {
                    return Ok(());
                }
                let default_pipe = std::ffi::OsStr::new(r"\\.\pipe\openssh-ssh-agent");
                let pipe = env_sock
                    .as_deref()
                    .filter(|value| !value.is_empty())
                    .unwrap_or(default_pipe);
                return match order {
                    WindowsAgentOrder::PageantThenOpenSsh => {
                        match authenticate_with_pageant(
                            session,
                            &endpoint.username,
                            endpoint.timeout,
                        )
                        .await
                        {
                            Ok(()) => Ok(()),
                            Err(pageant_err) => authenticate_with_named_pipe(
                                pipe,
                                session,
                                &endpoint.username,
                                endpoint.timeout,
                            )
                            .await
                            .map_err(|pipe_err| {
                                NetError::Authentication(format!(
                                    "SSH agent failed (Pageant: {pageant_err}; OpenSSH pipe: {pipe_err})"
                                ))
                            }),
                        }
                    }
                    WindowsAgentOrder::OpenSshThenPageant => {
                        match authenticate_with_named_pipe(
                            pipe,
                            session,
                            &endpoint.username,
                            endpoint.timeout,
                        )
                        .await
                        {
                            Ok(()) => Ok(()),
                            Err(pipe_err) => authenticate_with_pageant(
                                session,
                                &endpoint.username,
                                endpoint.timeout,
                            )
                            .await
                            .map_err(|pageant_err| {
                                NetError::Authentication(format!(
                                    "SSH agent failed (OpenSSH pipe: {pipe_err}; Pageant: {pageant_err})"
                                ))
                            }),
                        }
                    }
                    WindowsAgentOrder::ExplicitPipe => unreachable!(),
                };
            }
        }
        self.stored.authenticate(index, endpoint, session).await
    }
}

fn route(configs: &[SshTunnelConfig]) -> (Route, TransportAuth) {
    let route = Route {
        proxy: configs
            .first()
            .and_then(|c| c.use_system_proxy.then_some(ProxyHop::System)),
        hops: configs.iter().map(endpoint).collect(),
    };
    let auth = TransportAuth {
        stored: StoredAuth(configs.iter().map(credentials).collect()),
        #[cfg(windows)]
        agent_sockets: configs
            .iter()
            .map(|c| (c.auth_method == "agent").then(|| c.ssh_agent_sock_path.clone()))
            .collect(),
    };
    (route, auth)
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
    use std::ffi::OsStr;

    #[test]
    fn windows_agent_order_preserves_pageant_default_and_respects_overrides() {
        assert_eq!(
            windows_agent_order("", None),
            WindowsAgentOrder::PageantThenOpenSsh
        );
        assert_eq!(
            windows_agent_order("", Some(OsStr::new(""))),
            WindowsAgentOrder::PageantThenOpenSsh
        );
        assert_eq!(
            windows_agent_order("", Some(OsStr::new(r"\\.\pipe\custom-agent"))),
            WindowsAgentOrder::OpenSshThenPageant
        );
        assert_eq!(
            windows_agent_order(r"\\.\pipe\1password", None),
            WindowsAgentOrder::ExplicitPipe
        );
        assert_eq!(
            windows_agent_order(r"\\.\pipe\1password", Some(OsStr::new(r"\\.\pipe\other"))),
            WindowsAgentOrder::ExplicitPipe
        );
    }
}
