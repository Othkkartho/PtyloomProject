use crate::backend::{SessionBackend, SessionError};
use crate::net::strip_ipv6_brackets;
use async_trait::async_trait;
use bytes::{BufMut, Bytes, BytesMut};
use ptyloom_protocol::{TelnetConfig, TerminalSize};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc;

const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;
const OPT_SGA: u8 = 3;
const OPT_NAWS: u8 = 31;
const AUTO_LOGIN_TIMEOUT: Duration = Duration::from_secs(15);
const AUTO_LOGIN_TAIL_LIMIT: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AutoLoginState {
    WaitLogin,
    WaitPassword,
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AnsiStripState {
    Normal,
    Esc,
    Csi,
    Osc,
    OscEsc,
}

/// Pure prompt detector that automatically replies to initial Telnet login/password prompts.
pub struct TelnetAutoLogin {
    username: Option<String>,
    password: Option<String>,
    state: AutoLoginState,
    ansi_state: AnsiStripState,
    tail: Vec<u8>,
    started_at: Instant,
    timeout: Duration,
}

impl TelnetAutoLogin {
    pub fn new(username: Option<String>, password: Option<String>) -> Self {
        Self::with_timeout(username, password, AUTO_LOGIN_TIMEOUT)
    }

    pub fn with_timeout(
        username: Option<String>,
        password: Option<String>,
        timeout: Duration,
    ) -> Self {
        let clean_user = username.and_then(|u| {
            let trimmed = u.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        });
        let clean_pass = password.filter(|p| !p.is_empty());
        let state = if clean_user.is_some() {
            AutoLoginState::WaitLogin
        } else if clean_pass.is_some() {
            AutoLoginState::WaitPassword
        } else {
            AutoLoginState::Done
        };
        Self {
            username: clean_user,
            password: clean_pass,
            state,
            ansi_state: AnsiStripState::Normal,
            tail: Vec::with_capacity(AUTO_LOGIN_TAIL_LIMIT),
            started_at: Instant::now(),
            timeout,
        }
    }

    pub fn cancel(&mut self) {
        self.state = AutoLoginState::Done;
        self.tail.clear();
    }

    fn push_stripped(&mut self, bytes: &[u8]) {
        for &b in bytes {
            match self.ansi_state {
                AnsiStripState::Normal => {
                    if b == 0x1b {
                        self.ansi_state = AnsiStripState::Esc;
                    } else if b == b'\r' || b == b'\n' || b >= 0x20 {
                        self.tail.push(b);
                    }
                }
                AnsiStripState::Esc => {
                    self.ansi_state = match b {
                        b'[' => AnsiStripState::Csi,
                        b']' => AnsiStripState::Osc,
                        _ => AnsiStripState::Normal,
                    };
                }
                AnsiStripState::Csi => {
                    if (0x40..=0x7e).contains(&b) {
                        self.ansi_state = AnsiStripState::Normal;
                    }
                }
                AnsiStripState::Osc => {
                    if b == 0x07 {
                        self.ansi_state = AnsiStripState::Normal;
                    } else if b == 0x1b {
                        self.ansi_state = AnsiStripState::OscEsc;
                    }
                }
                AnsiStripState::OscEsc => {
                    if b == b'\\' {
                        self.ansi_state = AnsiStripState::Normal;
                    } else if b != 0x1b {
                        self.ansi_state = AnsiStripState::Osc;
                    }
                }
            }
        }
        if self.tail.len() > AUTO_LOGIN_TAIL_LIMIT {
            let drop_count = self.tail.len() - AUTO_LOGIN_TAIL_LIMIT;
            self.tail.drain(0..drop_count);
        }
    }

    fn trailing_line_lower(&self) -> String {
        let text = String::from_utf8_lossy(&self.tail);
        let last_line = text.rsplit(['\r', '\n']).next().unwrap_or("");
        last_line.trim().to_ascii_lowercase()
    }

    pub fn feed(&mut self, chunk: &[u8]) -> Option<Vec<u8>> {
        if self.state == AutoLoginState::Done {
            return None;
        }
        if self.started_at.elapsed() >= self.timeout {
            self.cancel();
            return None;
        }

        self.push_stripped(chunk);
        let line = self.trailing_line_lower();
        if line.is_empty() {
            return None;
        }

        match self.state {
            AutoLoginState::WaitLogin => {
                if line.contains("last login:") {
                    return None;
                }
                let is_login_prompt = ["login:", "username:", "user name:", "user:"]
                    .iter()
                    .any(|suffix| line.ends_with(suffix));
                if is_login_prompt {
                    let user = self.username.take()?;
                    self.tail.clear();
                    self.state = if self.password.is_some() {
                        AutoLoginState::WaitPassword
                    } else {
                        AutoLoginState::Done
                    };
                    return Some(format!("{user}\r\n").into_bytes());
                }
                None
            }
            AutoLoginState::WaitPassword => {
                let is_password_prompt = ["password:", "passcode:", "passphrase:"]
                    .iter()
                    .any(|suffix| line.ends_with(suffix));
                if is_password_prompt {
                    let pass = self.password.take()?;
                    self.tail.clear();
                    self.state = AutoLoginState::Done;
                    return Some(format!("{pass}\r\n").into_bytes());
                }
                None
            }
            AutoLoginState::Done => None,
        }
    }
}

enum TelnetCtrl {
    Write(Bytes),
    Resize(TerminalSize),
    Close,
}

pub struct TelnetBackend {
    ctrl_tx: mpsc::Sender<TelnetCtrl>,
}

impl TelnetBackend {
    pub async fn connect(
        cfg: TelnetConfig,
        output_tx: mpsc::Sender<Bytes>,
    ) -> Result<Self, SessionError> {
        let bare_host = strip_ipv6_brackets(&cfg.host);
        let stream = TcpStream::connect((bare_host, cfg.port))
            .await
            .map_err(|e| SessionError::Telnet(e.to_string()))?;
        let (mut reader, mut writer) = stream.into_split();
        let (ctrl_tx, mut ctrl_rx) = mpsc::channel::<TelnetCtrl>(256);
        let mut auto_login = TelnetAutoLogin::new(cfg.username, cfg.password);

        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            let mut clean = BytesMut::with_capacity(4096);
            let mut replies = BytesMut::with_capacity(64);
            let mut state = ParseState::Normal;

            loop {
                tokio::select! {
                    biased;
                    ctrl = ctrl_rx.recv() => {
                        match ctrl {
                            Some(TelnetCtrl::Write(data)) => {
                                auto_login.cancel();
                                if writer.write_all(&escape_iac(data)).await.is_err() {
                                    break;
                                }
                            }
                            Some(TelnetCtrl::Resize(sz)) => {
                                let naws = [
                                    IAC, SB, OPT_NAWS,
                                    (sz.cols >> 8) as u8, (sz.cols & 0xff) as u8,
                                    (sz.rows >> 8) as u8, (sz.rows & 0xff) as u8,
                                    IAC, SE,
                                ];
                                let _ = writer.write_all(&naws).await;
                            }
                            Some(TelnetCtrl::Close) | None => break,
                        }
                    }
                    res = reader.read(&mut buf) => {
                        match res {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                parse_telnet_bytes(&buf[..n], &mut state, &mut clean, &mut replies);
                                if !replies.is_empty() {
                                    let _ = writer.write_all(&replies.split()).await;
                                }
                                if !clean.is_empty() {
                                    let chunk = clean.split().freeze();
                                    let login_reply = auto_login.feed(&chunk);
                                    if output_tx.send(chunk).await.is_err() {
                                        break;
                                    }
                                    if let Some(reply) = login_reply {
                                        if writer.write_all(&reply).await.is_err() {
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });

        Ok(Self { ctrl_tx })
    }
}

/// Doubles `0xFF` data bytes as RFC 854 requires, so binary modem frames survive.
fn escape_iac(data: Bytes) -> Bytes {
    if !data.contains(&IAC) {
        return data;
    }
    let mut out = BytesMut::with_capacity(data.len() + 16);
    for &b in &data {
        out.put_u8(b);
        if b == IAC {
            out.put_u8(IAC);
        }
    }
    out.freeze()
}

enum ParseState {
    Normal,
    Iac,
    Negotiate(u8),
    Subnegotiate,
    SubIac,
}

fn parse_telnet_bytes(
    input: &[u8],
    state: &mut ParseState,
    clean: &mut BytesMut,
    replies: &mut BytesMut,
) {
    for &b in input {
        match *state {
            ParseState::Normal => {
                if b == IAC {
                    *state = ParseState::Iac;
                } else {
                    clean.put_u8(b);
                }
            }
            ParseState::Iac => match b {
                IAC => {
                    clean.put_u8(IAC);
                    *state = ParseState::Normal;
                }
                WILL | WONT | DO | DONT => *state = ParseState::Negotiate(b),
                SB => *state = ParseState::Subnegotiate,
                _ => *state = ParseState::Normal,
            },
            ParseState::Negotiate(cmd) => {
                match cmd {
                    DO => {
                        let resp = if b == OPT_NAWS || b == OPT_SGA { WILL } else { WONT };
                        replies.put_slice(&[IAC, resp, b]);
                    }
                    WILL => {
                        let resp = if b == OPT_SGA { DO } else { DONT };
                        replies.put_slice(&[IAC, resp, b]);
                    }
                    _ => {}
                }
                *state = ParseState::Normal;
            }
            ParseState::Subnegotiate => {
                if b == IAC {
                    *state = ParseState::SubIac;
                }
            }
            ParseState::SubIac => {
                if b == SE {
                    *state = ParseState::Normal;
                } else if b != IAC {
                    *state = ParseState::Subnegotiate;
                }
            }
        }
    }
}

#[async_trait]
impl SessionBackend for TelnetBackend {
    async fn write(&self, data: Bytes) -> Result<(), SessionError> {
        self.ctrl_tx
            .send(TelnetCtrl::Write(data))
            .await
            .map_err(|_| SessionError::Closed)
    }

    async fn resize(&self, size: TerminalSize) -> Result<(), SessionError> {
        self.ctrl_tx
            .send(TelnetCtrl::Resize(size))
            .await
            .map_err(|_| SessionError::Closed)
    }

    async fn close(&self) -> Result<(), SessionError> {
        let _ = self.ctrl_tx.send(TelnetCtrl::Close).await;
        Ok(())
    }

    /// Telnet has no side channel to probe; a missing `rz` surfaces as a trigger timeout instead.
    async fn check_lrzsz_available(&self) -> Result<bool, SessionError> {
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_login_handles_split_ansi_login_and_password_prompts() {
        let mut login = TelnetAutoLogin::new(Some("telnettest".into()), Some("test00!".into()));
        assert_eq!(login.feed(b"Last login: Tue Dec 23 10:00:00\r\n"), None);
        assert_eq!(login.feed(b"\x1b[32mhost log"), None);
        assert_eq!(
            login.feed(b"in:\x1b[0m "),
            Some(b"telnettest\r\n".to_vec())
        );
        assert_eq!(login.feed(b"telnettest\r\nPass"), None);
        assert_eq!(login.feed(b"word: "), Some(b"test00!\r\n".to_vec()));
        assert_eq!(login.feed(b"login: "), None);
    }

    #[test]
    fn auto_login_password_only_and_cancel_on_manual_input() {
        let mut pw_only = TelnetAutoLogin::new(None, Some("secret".into()));
        assert_eq!(pw_only.feed(b"Passcode: "), Some(b"secret\r\n".to_vec()));
        assert_eq!(pw_only.feed(b"Password: "), None);

        let mut cancelled = TelnetAutoLogin::new(Some("alice".into()), Some("pw".into()));
        cancelled.cancel();
        assert_eq!(cancelled.feed(b"login: "), None);
        assert_eq!(cancelled.feed(b"Password: "), None);
    }

    #[test]
    fn escape_iac_doubles_only_0xff() {
        assert_eq!(escape_iac(Bytes::from_static(b"ls\r")), &b"ls\r"[..]);
        assert_eq!(
            escape_iac(Bytes::from_static(&[1, IAC, 2])),
            &[1, IAC, IAC, 2][..]
        );
    }

    #[test]
    fn auto_login_respects_timeout() {
        let mut login = TelnetAutoLogin::with_timeout(
            Some("alice".into()),
            Some("pw".into()),
            Duration::from_secs(0),
        );
        assert_eq!(login.feed(b"login: "), None);
    }
}
