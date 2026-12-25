import type { TabItem } from '../types/index.ts';

export type SecurityLevel = 'encrypted' | 'unencrypted' | 'local' | 'disconnected';

export interface SessionSecurityInfo {
  level: SecurityLevel;
  labelKey: 'statusSecure' | 'statusInsecure' | 'statusLocal' | 'statusDisconnected';
  detail: string;
}

export function resolveSessionSecurityStatus(tab: TabItem | null | undefined): SessionSecurityInfo {
  if (!tab) {
    return { level: 'disconnected', labelKey: 'statusDisconnected', detail: 'No session' };
  }
  if (tab.kind === 'settings') {
    return { level: 'local', labelKey: 'statusLocal', detail: 'Settings' };
  }
  if (tab.kind === 'sftp') {
    if (tab.status !== 'connected') {
      return { level: 'disconnected', labelKey: 'statusDisconnected', detail: tab.hostLabel };
    }
    const proto = (tab.transferProtocol ?? 'sftp').toLowerCase();
    if (proto === 'ftp') {
      return { level: 'unencrypted', labelKey: 'statusInsecure', detail: 'FTP (Plaintext)' };
    }
    if (proto === 'ftps' || proto === 'ftpes') {
      return { level: 'encrypted', labelKey: 'statusSecure', detail: `${proto.toUpperCase()} (TLS)` };
    }
    return {
      level: 'encrypted',
      labelKey: 'statusSecure',
      detail: `${proto.toUpperCase()} (SSH Encrypted)`,
    };
  }

  // Terminal tab: unwrap leftmost pane
  let node: TabItem extends never ? never : { type: string; first?: unknown; status?: string; protocol?: string } =
    tab.root as unknown as { type: string; first?: unknown; status?: string; protocol?: string };
  while (node && node.type === 'split' && node.first) {
    node = node.first as typeof node;
  }
  const status = node?.status ?? 'closed';
  const proto = node?.protocol ?? 'local_pty';

  if (status !== 'connected') {
    return { level: 'disconnected', labelKey: 'statusDisconnected', detail: proto.toUpperCase() };
  }
  if (proto === 'ssh') {
    return { level: 'encrypted', labelKey: 'statusSecure', detail: 'SSH Encrypted' };
  }
  if (proto === 'telnet') {
    return { level: 'unencrypted', labelKey: 'statusInsecure', detail: 'Telnet (Plaintext)' };
  }
  return { level: 'local', labelKey: 'statusLocal', detail: 'Local PTY' };
}

export function formatTrafficBytes(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTrafficRate(bytesPerSec: number): string {
  return `${formatTrafficBytes(bytesPerSec)}/s`;
}
