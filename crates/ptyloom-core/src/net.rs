use std::net::{IpAddr, Ipv6Addr};

/// Strips surrounding IPv6 square brackets (e.g., `[::1]` -> `::1`) and trims whitespace.
pub fn strip_ipv6_brackets(host: &str) -> &str {
    let trimmed = host.trim();
    if let Some(inner) = trimmed.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        inner.trim()
    } else {
        trimmed
    }
}

/// Returns true if `host` represents an IPv6 address literal (raw, bracketed, or with zone ID).
pub fn is_ipv6_literal(host: &str) -> bool {
    let bare = strip_ipv6_brackets(host);
    if bare.is_empty() {
        return false;
    }
    let addr_part = bare.split('%').next().unwrap_or(bare);
    if addr_part.parse::<Ipv6Addr>().is_ok() {
        return true;
    }
    if addr_part.parse::<IpAddr>().is_ok() {
        return false;
    }
    bare.chars().filter(|&c| c == ':').count() >= 2
}

/// Formats a host and port into `host:port` for IPv4/hostnames or `[host]:port` for IPv6 literals.
pub fn format_host_port(host: &str, port: u16) -> String {
    let bare = strip_ipv6_brackets(host);
    if is_ipv6_literal(bare) {
        format!("[{bare}]:{port}")
    } else {
        format!("{bare}:{port}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_brackets_handles_ipv6_and_regular_hosts() {
        assert_eq!(strip_ipv6_brackets("[::1]"), "::1");
        assert_eq!(strip_ipv6_brackets(" [2001:db8::1] "), "2001:db8::1");
        assert_eq!(strip_ipv6_brackets("::1"), "::1");
        assert_eq!(strip_ipv6_brackets("127.0.0.1"), "127.0.0.1");
        assert_eq!(strip_ipv6_brackets("example.com"), "example.com");
    }

    #[test]
    fn detects_ipv6_literals_including_zone_ids() {
        assert!(is_ipv6_literal("::1"));
        assert!(is_ipv6_literal("[::1]"));
        assert!(is_ipv6_literal("2001:db8::1"));
        assert!(is_ipv6_literal("[2001:db8::1]"));
        assert!(is_ipv6_literal("fe80::1%eth0"));
        assert!(is_ipv6_literal("[fe80::1%25eth0]"));
        assert!(!is_ipv6_literal("127.0.0.1"));
        assert!(!is_ipv6_literal("example.com"));
        assert!(!is_ipv6_literal(""));
    }

    #[test]
    fn format_host_port_brackets_ipv6_only() {
        assert_eq!(format_host_port("::1", 22), "[::1]:22");
        assert_eq!(format_host_port("[::1]", 2222), "[::1]:2222");
        assert_eq!(format_host_port("2001:db8::1", 21), "[2001:db8::1]:21");
        assert_eq!(format_host_port("fe80::1%eth0", 23), "[fe80::1%eth0]:23");
        assert_eq!(format_host_port("127.0.0.1", 22), "127.0.0.1:22");
        assert_eq!(format_host_port("example.com", 990), "example.com:990");
    }
}
