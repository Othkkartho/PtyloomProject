import type { QuickConnectProtocol } from '../types';

export interface ParsedSshTarget {
  username?: string;
  host?: string;
  port?: number;
}

export interface ParsedQuickConnectTarget extends ParsedSshTarget {
  protocol: QuickConnectProtocol;
  explicitProtocol: boolean;
}

export function stripIpv6Brackets(host: string): string {
  const trimmed = host.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function isIpv6Literal(host: string): boolean {
  const bare = stripIpv6Brackets(host);
  if (!bare) return false;
  let colonCount = 0;
  for (let i = 0; i < bare.length; i++) {
    if (bare[i] === ':') colonCount++;
  }
  return colonCount >= 2;
}

export function formatHostPort(host: string, port: number): string {
  const bare = stripIpv6Brackets(host);
  return isIpv6Literal(bare) ? `[${bare}]:${port}` : `${bare}:${port}`;
}

/**
 * Returns default TCP port and username for each quick-connect protocol.
 */
export function getQuickConnectDefaults(protocol: QuickConnectProtocol): {
  port: number;
  username: string;
} {
  switch (protocol) {
    case 'ftp':
    case 'ftpes':
      return { port: 21, username: 'anonymous' };
    case 'ftps':
      return { port: 990, username: 'anonymous' };
    case 'ssh':
    case 'sftp':
    default:
      return { port: 22, username: 'root' };
  }
}

/**
 * Parses quick connection strings for SSH, SFTP, FTP, FTPS, and FTPES such as:
 * - `test@192.168.0.1`
 * - `test@192.168.0.1:2222`
 * - `ssh test@192.168.0.1 -p 2222`
 * - `ftp://user@127.0.0.1:2121`
 * - `ftps://user@host:990`, `ftpes://user@host:21`, `sftp://user@host:22`
 */
export function parseQuickConnectTarget(
  raw: string,
  fallbackProtocol: QuickConnectProtocol = 'ssh'
): ParsedQuickConnectTarget | null {
  let text = raw.trim();
  if (!text) return null;

  let protocol: QuickConnectProtocol = fallbackProtocol;
  let explicitProtocol = false;

  const schemeMatch = text.match(/^(ssh|sftp|ftpes|ftps|ftp):\/\/(.*)$/i);
  if (schemeMatch) {
    protocol = schemeMatch[1].toLowerCase() as QuickConnectProtocol;
    explicitProtocol = true;
    text = schemeMatch[2].trim();
  } else {
    const cliMatch = text.match(/^(ssh|sftp|ftpes|ftps|ftp)\s+(.*)$/i);
    if (cliMatch) {
      protocol = cliMatch[1].toLowerCase() as QuickConnectProtocol;
      explicitProtocol = true;
      text = cliMatch[2].trim();
    }
  }

  let port: number | undefined;
  const pFlagMatch = text.match(/(?:^|\s)-p\s+(\d+)(?:\s|$)/i);
  if (pFlagMatch) {
    const parsedPort = Number(pFlagMatch[1]);
    if (parsedPort > 0 && parsedPort <= 65535) {
      port = parsedPort;
    }
    text = text.replace(pFlagMatch[0], ' ').trim();
  }

  // Strip optional URL path suffix (e.g. ftp://user@host:21/dir)
  const firstToken = text.split(/\s+/)[0];
  if (!firstToken) return null;
  const slashIdx = firstToken.indexOf('/');
  const target = slashIdx !== -1 ? firstToken.slice(0, slashIdx) : firstToken;
  if (!target) return null;

  let username: string | undefined;
  let hostPort = target;
  const atIdx = target.indexOf('@');
  if (atIdx !== -1) {
    const userPart = target.slice(0, atIdx).trim();
    if (userPart) username = userPart;
    hostPort = target.slice(atIdx + 1).trim();
  }

  if (!hostPort) {
    return null;
  }

  let host = hostPort;
  if (hostPort.startsWith('[')) {
    const closeBracket = hostPort.indexOf(']');
    if (closeBracket !== -1) {
      host = hostPort.slice(1, closeBracket);
      const rest = hostPort.slice(closeBracket + 1);
      if (rest.startsWith(':')) {
        const p = Number(rest.slice(1));
        if (p > 0 && p <= 65535 && port === undefined) port = p;
      }
    }
  } else {
    const colonCount = (hostPort.match(/:/g) ?? []).length;
    if (colonCount >= 2) {
      // Bare IPv6 address literal (e.g. ::1, 2001:db8::1, fe80::1%eth0)
      host = hostPort;
    } else if (colonCount === 1) {
      const colonIdx = hostPort.lastIndexOf(':');
      const maybePort = Number(hostPort.slice(colonIdx + 1));
      if (maybePort > 0 && maybePort <= 65535) {
        host = hostPort.slice(0, colonIdx);
        if (port === undefined) port = maybePort;
      }
    }
  }

  if (!host) return null;
  return { protocol, explicitProtocol, username, host, port };
}

/**
 * Parses quick SSH connection strings (preserved for backward compatibility).
 */
export function parseSshTarget(raw: string): ParsedSshTarget | null {
  const parsed = parseQuickConnectTarget(raw, 'ssh');
  if (!parsed) return null;
  return {
    username: parsed.username,
    host: parsed.host,
    port: parsed.port,
  };
}
