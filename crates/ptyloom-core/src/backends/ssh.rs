use crate::backend::{SessionBackend, SessionError};
use crate::backends::sftp::{detect_remote_os, parse_etc_passwd_or_group, SftpClient};
use async_trait::async_trait;
use bytes::Bytes;
use ptyloom_protocol::{RemoteOsKind, SshAuth, TerminalSize};
use russh::{client, ChannelMsg};
use russh_sftp::client::SftpSession;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, Mutex};

pub struct SshClientHandler;

#[async_trait]
impl client::Handler for SshClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &russh_keys::key::PublicKey,
    ) -> Result<bool, Self::Error> {
        // Production builds integrate StorageRepository::verify_or_store_host_key here.
        Ok(true)
    }

    async fn disconnected(
        &mut self,
        reason: client::DisconnectReason<Self::Error>,
    ) -> Result<(), Self::Error> {
        tracing::warn!("SSH session disconnected: {:?}", reason);
        match reason {
            client::DisconnectReason::ReceivedDisconnect(_) => Ok(()),
            client::DisconnectReason::Error(e) => Err(e),
        }
    }
}

pub(crate) fn build_ssh_client_config() -> client::Config {
    client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 10,
        ..Default::default()
    }
}

enum SshControl {
    Write(Bytes),
    Resize(TerminalSize),
    Close,
}

pub struct SshBackend {
    handle: Arc<client::Handle<SshClientHandler>>,
    ctrl_tx: Option<mpsc::Sender<SshControl>>,
    sftp_cache: Mutex<Option<Arc<SftpClient>>>,
}

impl SshBackend {
    async fn connect_and_authenticate(
        host: &str,
        port: u16,
        username: String,
        auth: SshAuth,
    ) -> Result<Arc<client::Handle<SshClientHandler>>, SessionError> {
        let config = Arc::new(build_ssh_client_config());

        let stream = TcpStream::connect((host, port))
            .await
            .map_err(|e| SessionError::Ssh(e.to_string()))?;
        let _ = stream.set_nodelay(true);
        let tcp_ka = socket2::TcpKeepalive::new()
            .with_time(Duration::from_secs(30))
            .with_interval(Duration::from_secs(10));
        let _ = socket2::SockRef::from(&stream).set_tcp_keepalive(&tcp_ka);

        let mut handle = client::connect_stream(config, stream, SshClientHandler)
            .await
            .map_err(|e| SessionError::Ssh(e.to_string()))?;

        let authenticated = match auth {
            SshAuth::None => {
                let none_ok = handle
                    .authenticate_none(username.clone())
                    .await
                    .map_err(|e| SessionError::Ssh(e.to_string()))?;
                if none_ok {
                    true
                } else {
                    handle
                        .authenticate_password(username, "")
                        .await
                        .unwrap_or(false)
                }
            }
            SshAuth::Password { password } => handle
                .authenticate_password(username, password)
                .await
                .map_err(|e| SessionError::Ssh(e.to_string()))?,
            SshAuth::PrivateKey {
                key_path,
                passphrase,
            } => {
                let key_pair = russh_keys::load_secret_key(key_path, passphrase.as_deref())
                    .map_err(|e| SessionError::Ssh(e.to_string()))?;
                handle
                    .authenticate_publickey(username, Arc::new(key_pair))
                    .await
                    .map_err(|e| SessionError::Ssh(e.to_string()))?
            }
        };

        if !authenticated {
            return Err(SessionError::Ssh("SSH authentication failed".into()));
        }

        Ok(Arc::new(handle))
    }

    pub async fn connect(
        host: String,
        port: u16,
        username: String,
        auth: SshAuth,
        size: TerminalSize,
        output_tx: mpsc::Sender<Bytes>,
    ) -> Result<Self, SessionError> {
        let handle = Self::connect_and_authenticate(&host, port, username, auth).await?;
        let mut channel = handle
            .channel_open_session()
            .await
            .map_err(|e| SessionError::Ssh(e.to_string()))?;

        channel
            .request_pty(
                false,
                "xterm-256color",
                size.cols.max(2) as u32,
                size.rows.max(2) as u32,
                0,
                0,
                &[],
            )
            .await
            .map_err(|e| SessionError::Ssh(e.to_string()))?;

        channel
            .request_shell(false)
            .await
            .map_err(|e| SessionError::Ssh(e.to_string()))?;

        let (ctrl_tx, mut ctrl_rx) = mpsc::channel::<SshControl>(256);
        let handle_guard = Arc::clone(&handle);

        tokio::spawn(async move {
            let _keep_alive = handle_guard;
            loop {
                tokio::select! {
                    biased;
                    ctrl = ctrl_rx.recv() => {
                        match ctrl {
                            Some(SshControl::Write(data)) => {
                                if let Err(err) = channel.data(&data[..]).await {
                                    tracing::warn!("SSH channel write failed, closing loop: {err}");
                                    break;
                                }
                            }
                            Some(SshControl::Resize(sz)) => {
                                let _ = channel
                                    .window_change(sz.cols.max(2) as u32, sz.rows.max(2) as u32, 0, 0)
                                    .await;
                            }
                            Some(SshControl::Close) | None => {
                                tracing::debug!("SSH control close requested");
                                let _ = channel.eof().await;
                                let _ = channel.close().await;
                                break;
                            }
                        }
                    }
                    msg = channel.wait() => {
                        match msg {
                            Some(ChannelMsg::Data { data })
                            | Some(ChannelMsg::ExtendedData { data, .. }) => {
                                let bytes = Bytes::copy_from_slice(&data);
                                if output_tx.send(bytes).await.is_err() {
                                    tracing::warn!("SSH output_tx closed, breaking channel loop");
                                    break;
                                }
                            }
                            Some(ChannelMsg::Eof) => {
                                tracing::debug!("SSH channel received EOF");
                                break;
                            }
                            Some(ChannelMsg::Close) => {
                                tracing::debug!("SSH channel received Close");
                                break;
                            }
                            None => {
                                tracing::debug!("SSH channel wait returned None");
                                break;
                            }
                            _ => {}
                        }
                    }
                }
            }
        });

        Ok(Self {
            handle,
            ctrl_tx: Some(ctrl_tx),
            sftp_cache: Mutex::new(None),
        })
    }

    /// Connects and authenticates an SSH transport exclusively for SFTP operations without opening a PTY shell.
    pub async fn connect_sftp_only(
        host: String,
        port: u16,
        username: String,
        auth: SshAuth,
    ) -> Result<Self, SessionError> {
        let handle = Self::connect_and_authenticate(&host, port, username, auth).await?;
        Ok(Self {
            handle,
            ctrl_tx: None,
            sftp_cache: Mutex::new(None),
        })
    }

    /// Tests SSH connectivity and authentication without opening a persistent PTY channel.
    pub async fn test_connect(
        host: String,
        port: u16,
        username: String,
        auth: SshAuth,
    ) -> Result<(), SessionError> {
        let config = Arc::new(client::Config {
            inactivity_timeout: Some(Duration::from_secs(10)),
            ..Default::default()
        });

        let mut handle = client::connect(config, (host.as_str(), port), SshClientHandler)
            .await
            .map_err(|e| SessionError::Ssh(e.to_string()))?;

        let authenticated = match auth {
            SshAuth::None => {
                let none_ok = handle
                    .authenticate_none(username.clone())
                    .await
                    .map_err(|e| SessionError::Ssh(e.to_string()))?;
                if none_ok {
                    true
                } else {
                    handle
                        .authenticate_password(username, "")
                        .await
                        .unwrap_or(false)
                }
            }
            SshAuth::Password { password } => handle
                .authenticate_password(username, password)
                .await
                .map_err(|e| SessionError::Ssh(e.to_string()))?,
            SshAuth::PrivateKey {
                key_path,
                passphrase,
            } => {
                let key_pair = russh_keys::load_secret_key(key_path, passphrase.as_deref())
                    .map_err(|e| SessionError::Ssh(e.to_string()))?;
                handle
                    .authenticate_publickey(username, Arc::new(key_pair))
                    .await
                    .map_err(|e| SessionError::Ssh(e.to_string()))?
            }
        };

        let _ = handle
            .disconnect(russh::Disconnect::ByApplication, "", "en")
            .await;

        if !authenticated {
            return Err(SessionError::Ssh("SSH authentication failed".into()));
        }
        Ok(())
    }

    /// Starts a local TCP port forward multiplexed over the active SSH connection.
    pub async fn start_local_forward(
        &self,
        bind_addr: &str,
        target_host: String,
        target_port: u16,
    ) -> Result<(), SessionError> {
        let listener = TcpListener::bind(bind_addr).await?;
        let handle = Arc::clone(&self.handle);
        tokio::spawn(async move {
            while let Ok((mut inbound, _)) = listener.accept().await {
                let h = Arc::clone(&handle);
                let host = target_host.clone();
                tokio::spawn(async move {
                    if let Ok(ch) = h
                        .channel_open_direct_tcpip(host, target_port as u32, "127.0.0.1", 0)
                        .await
                    {
                        let stream = ch.into_stream();
                        let (mut ri, mut wi) = inbound.split();
                        let (mut rs, mut ws) = tokio::io::split(stream);
                        let _ = tokio::join!(
                            async {
                                let mut buf = [0u8; 8192];
                                while let Ok(n) = ri.read(&mut buf).await {
                                    if n == 0 || ws.write_all(&buf[..n]).await.is_err() {
                                        break;
                                    }
                                }
                            },
                            async {
                                let mut buf = [0u8; 8192];
                                while let Ok(n) = rs.read(&mut buf).await {
                                    if n == 0 || wi.write_all(&buf[..n]).await.is_err() {
                                        break;
                                    }
                                }
                            }
                        );
                    }
                });
            }
        });
        Ok(())
    }

    /// Runs a short-lived non-interactive command over an exec channel (e.g. OS detection).
    pub async fn exec_oneshot(&self, command: &str) -> Option<String> {
        let mut channel = self.handle.channel_open_session().await.ok()?;
        channel.exec(true, command).await.ok()?;
        let mut out = Vec::new();
        let res = tokio::time::timeout(Duration::from_secs(2), async {
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::Data { data } => out.extend_from_slice(&data),
                    ChannelMsg::Eof | ChannelMsg::Close => break,
                    _ => {}
                }
            }
        })
        .await;
        let _ = channel.close().await;
        if res.is_err() && out.is_empty() {
            return None;
        }
        let text = String::from_utf8_lossy(&out).trim().to_string();
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    }
}

#[async_trait]
impl SessionBackend for SshBackend {
    async fn write(&self, data: Bytes) -> Result<(), SessionError> {
        let tx = self.ctrl_tx.as_ref().ok_or(SessionError::Closed)?;
        tx.send(SshControl::Write(data))
            .await
            .map_err(|_| SessionError::Closed)
    }

    async fn resize(&self, size: TerminalSize) -> Result<(), SessionError> {
        let tx = self.ctrl_tx.as_ref().ok_or(SessionError::Closed)?;
        tx.send(SshControl::Resize(size))
            .await
            .map_err(|_| SessionError::Closed)
    }

    async fn close(&self) -> Result<(), SessionError> {
        if let Some(tx) = &self.ctrl_tx {
            let _ = tx.send(SshControl::Close).await;
        }
        let _ = self
            .handle
            .disconnect(russh::Disconnect::ByApplication, "", "en")
            .await;
        Ok(())
    }

    async fn sftp(&self) -> Result<Arc<SftpClient>, SessionError> {
        let mut guard = self.sftp_cache.lock().await;
        if let Some(existing) = guard.as_ref() {
            return Ok(Arc::clone(existing));
        }

        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;

        let sftp_session = SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;

        let home_dir = sftp_session
            .canonicalize(".")
            .await
            .unwrap_or_else(|_| ".".into());

        let initial_os = detect_remote_os(&home_dir, None);
        let remote_os = if initial_os == RemoteOsKind::Windows {
            RemoteOsKind::Windows
        } else {
            let uname = self.exec_oneshot("uname -s").await;
            detect_remote_os(&home_dir, uname.as_deref())
        };

        let (uid_map, gid_map) = if matches!(remote_os, RemoteOsKind::Linux | RemoteOsKind::Macos)
        {
            let passwd_bytes = sftp_session.read("/etc/passwd").await.ok();
            let group_bytes = sftp_session.read("/etc/group").await.ok();
            let uids = passwd_bytes
                .map(|b| parse_etc_passwd_or_group(&String::from_utf8_lossy(&b)))
                .unwrap_or_default();
            let gids = group_bytes
                .map(|b| parse_etc_passwd_or_group(&String::from_utf8_lossy(&b)))
                .unwrap_or_default();
            (uids, gids)
        } else {
            (HashMap::new(), HashMap::new())
        };

        let client = Arc::new(SftpClient::new(
            sftp_session,
            home_dir,
            remote_os,
            uid_map,
            gid_map,
        ));
        *guard = Some(Arc::clone(&client));
        Ok(client)
    }

    async fn open_sftp_transfer_session(&self) -> Result<SftpSession, SessionError> {
        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_client_config_disables_inactivity_timeout_and_uses_resilient_keepalive() {
        let cfg = build_ssh_client_config();
        assert!(cfg.inactivity_timeout.is_none());
        assert_eq!(cfg.keepalive_interval, Some(Duration::from_secs(30)));
        assert_eq!(cfg.keepalive_max, 10);
    }
}
