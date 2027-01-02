use crate::backends::scp::ScpClient;
use crate::backends::sftp::SftpClient;
use async_trait::async_trait;
use bytes::Bytes;
use ptyloom_protocol::TerminalSize;
use std::sync::Arc;
use thiserror::Error;

/// Unified remote file client supporting SFTP with automatic SCP fallback.
#[derive(Clone)]
pub enum RemoteFileClient {
    Sftp(Arc<SftpClient>),
    Scp(Arc<ScpClient>),
}

#[derive(Debug, Error)]
pub enum SessionError {
    #[error("Session not found: {0}")]
    NotFound(u32),
    #[error("PTY error: {0}")]
    Pty(String),
    #[error("SSH error: {0}")]
    Ssh(String),
    #[error("SFTP error: {0}")]
    Sftp(String),
    #[error("FTP error: {0}")]
    Ftp(String),
    #[error("Telnet error: {0}")]
    Telnet(String),
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Session already closed")]
    Closed,
    #[error("Operation unsupported for this protocol")]
    Unsupported,
}

#[async_trait]
pub trait SessionBackend: Send + Sync {
    async fn write(&self, data: Bytes) -> Result<(), SessionError>;
    async fn resize(&self, size: TerminalSize) -> Result<(), SessionError>;
    async fn close(&self) -> Result<(), SessionError>;

    /// Returns a multiplexed SFTP client if the session supports SFTP (e.g., SSH).
    async fn sftp(&self) -> Result<Arc<SftpClient>, SessionError> {
        Err(SessionError::Unsupported)
    }

    /// Returns an SFTP client, or falls back automatically to SCP if SFTP subsystem is unavailable.
    async fn remote_file_client(&self) -> Result<RemoteFileClient, SessionError> {
        self.sftp().await.map(RemoteFileClient::Sftp)
    }

    /// Opens an isolated SFTP channel for heavy file transfers so browsing & terminal I/O stay responsive.
    async fn open_sftp_transfer_session(
        &self,
    ) -> Result<russh_sftp::client::SftpSession, SessionError> {
        Err(SessionError::Unsupported)
    }

    /// Reports whether the remote host has the `lrzsz` tools (`rz`/`sz`) installed.
    async fn check_lrzsz_available(&self) -> Result<bool, SessionError> {
        Ok(false)
    }
}
