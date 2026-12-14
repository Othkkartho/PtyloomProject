use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum FtpTlsMode {
    #[default]
    None,
    Explicit,
    Implicit,
}

impl FtpTlsMode {
    pub fn from_protocol_and_opt(protocol: &str, raw: Option<&str>) -> Self {
        match raw.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "none" | "plain" | "ftp" => FtpTlsMode::None,
            "implicit" | "ftps" => FtpTlsMode::Implicit,
            "explicit" | "ftpes" => FtpTlsMode::Explicit,
            "" => {
                if protocol.eq_ignore_ascii_case("ftps") {
                    FtpTlsMode::Explicit
                } else {
                    FtpTlsMode::None
                }
            }
            _ => FtpTlsMode::None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpConnectionConfig {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub tls_mode: FtpTlsMode,
    #[serde(default = "default_true")]
    pub passive: bool,
    #[serde(default)]
    pub ignore_cert: bool,
}

fn default_true() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::FtpTlsMode;

    #[test]
    fn resolves_ftp_sub_protocols_and_legacy_ftps() {
        assert_eq!(FtpTlsMode::from_protocol_and_opt("ftp", None), FtpTlsMode::None);
        assert_eq!(
            FtpTlsMode::from_protocol_and_opt("ftp", Some("none")),
            FtpTlsMode::None
        );
        assert_eq!(
            FtpTlsMode::from_protocol_and_opt("ftp", Some("implicit")),
            FtpTlsMode::Implicit
        );
        assert_eq!(
            FtpTlsMode::from_protocol_and_opt("ftp", Some("explicit")),
            FtpTlsMode::Explicit
        );
        assert_eq!(
            FtpTlsMode::from_protocol_and_opt("ftps", None),
            FtpTlsMode::Explicit
        );
    }
}
