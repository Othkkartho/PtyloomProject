import type { TaskProgressState } from '../types/index.ts';

export interface TaskProgressCallbacks {
  onProgress: (state: TaskProgressState | null) => void;
  onCompleted: (summary: string) => void;
}

const PROGRESS_BAR_RE =
  /(?:\[[\s=>#\-*█▓▒░.]+\]|[\s|])(\d{1,3}(?:\.\d+)?)\s*%/;
const DOWNLOAD_PCT_RE =
  /(?:progress|downloading|uploading|extracting|installing|building|copying|transferring|syncing|fetching|receiving|sending)[^\r\n]{0,40}?(\d{1,3}(?:\.\d+)?)\s*%/i;
const RSYNC_PCT_RE = /^\s*[\d,.]+[KMGTP]?\s+(\d{1,3})%\s+[\d.]+[kMGTP]?B\/s/i;
const WGET_CURL_PCT_RE = /^\s*(\d{1,3}(?:\.\d+)?)\s+[\d.]+[kMGTP]?\s+\d+/;
const APT_PROGRESS_RE = /Progress:\s*\[\s*(\d{1,3})%\s*\]/i;

function stripAnsi(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

/**
 * Parses ConEmu / Windows Terminal OSC 9;4;<state>;<progress> sequences.
 */
export function parseOsc9Progress(data: string): TaskProgressState | null | undefined {
  if (!data.startsWith('4;')) return undefined;
  const parts = data.split(';');
  const code = Number(parts[1]);
  const pctRaw = parts[2] !== undefined ? Number(parts[2]) : NaN;
  const percent = Number.isFinite(pctRaw) ? Math.max(0, Math.min(100, Math.round(pctRaw))) : 0;

  switch (code) {
    case 0:
      return null;
    case 1:
      return { state: 'normal', percent };
    case 2:
      return { state: 'error', percent: percent || 100 };
    case 3:
      return { state: 'indeterminate', percent: 0 };
    case 4:
      return { state: 'paused', percent };
    default:
      return undefined;
  }
}

export class TaskProgressDetector {
  private current: TaskProgressState | null = null;
  private hadActiveProgress = false;
  private commandStartedAt: number | null = null;
  private lineTail = '';
  private sawCarriageReturn = false;
  private callbacks: TaskProgressCallbacks;

  constructor(callbacks: TaskProgressCallbacks) {
    this.callbacks = callbacks;
  }

  public getState(): TaskProgressState | null {
    return this.current;
  }

  public handleOsc9(data: string): boolean {
    const parsed = parseOsc9Progress(data);
    if (parsed === undefined) return false;
    if (parsed === null) {
      if (this.hadActiveProgress && this.current && this.current.state !== 'error') {
        this.hadActiveProgress = false;
        this.current = { state: 'completed', percent: 100 };
        this.callbacks.onProgress(this.current);
        this.callbacks.onCompleted('Task completed');
      } else {
        this.hadActiveProgress = false;
        this.current = null;
        this.callbacks.onProgress(null);
      }
      return true;
    }
    this.hadActiveProgress = parsed.state === 'normal' || parsed.state === 'indeterminate';
    this.current = parsed;
    this.callbacks.onProgress(parsed);
    if (parsed.state === 'normal' && parsed.percent >= 100) {
      this.hadActiveProgress = false;
      this.current = { state: 'completed', percent: 100, label: parsed.label };
      this.callbacks.onProgress(this.current);
      this.callbacks.onCompleted('Task completed (100%)');
    }
    return true;
  }

  public handleOsc133(data: string, now = Date.now()): void {
    const tag = data.trim().split(';')[0];
    if (tag === 'C') {
      this.commandStartedAt = now;
    } else if (tag === 'D') {
      const elapsed = this.commandStartedAt !== null ? now - this.commandStartedAt : 0;
      this.commandStartedAt = null;
      if (this.hadActiveProgress || elapsed >= 8000) {
        this.hadActiveProgress = false;
        const exitCodeStr = data.split(';')[1];
        const failed = exitCodeStr !== undefined && Number(exitCodeStr) !== 0;
        if (failed) {
          this.current = { state: 'error', percent: 100 };
          this.callbacks.onProgress(this.current);
          this.callbacks.onCompleted(`Task finished with exit code ${exitCodeStr}`);
        } else {
          this.current = { state: 'completed', percent: 100 };
          this.callbacks.onProgress(this.current);
          this.callbacks.onCompleted('Task completed');
        }
      }
    }
  }

  public feedText(rawChunk: string): void {
    const clean = stripAnsi(rawChunk);
    if (!clean) return;

    if (clean.includes('\r')) {
      this.sawCarriageReturn = true;
    }

    const combined = this.lineTail + clean;
    const segments = combined.split(/[\r\n]+/);
    this.lineTail = segments.pop()?.slice(-160) ?? '';

    const toInspect = [...segments];
    if (this.lineTail && clean.includes('\r')) {
      toInspect.push(this.lineTail);
    }

    for (const seg of toInspect) {
      const line = seg.trim();
      if (!line) continue;
      // Avoid static filesystem usage lines like `/dev/sda1 50G 20G 30G 40% /`
      if (/^\/dev\//i.test(line) || /\bFilesystem\b|\bUse%\b/i.test(line)) {
        continue;
      }

      let pct: number | null = null;
      const apt = line.match(APT_PROGRESS_RE);
      const rsync = line.match(RSYNC_PCT_RE);
      const dl = line.match(DOWNLOAD_PCT_RE);
      const bar = this.sawCarriageReturn ? line.match(PROGRESS_BAR_RE) : null;
      const curl = this.sawCarriageReturn ? line.match(WGET_CURL_PCT_RE) : null;

      if (apt) pct = Number(apt[1]);
      else if (rsync) pct = Number(rsync[1]);
      else if (dl) pct = Number(dl[1]);
      else if (bar) pct = Number(bar[1]);
      else if (curl) pct = Number(curl[1]);

      if (pct !== null && Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        const rounded = Math.round(pct);
        if (rounded < 100) {
          this.hadActiveProgress = true;
          this.current = { state: 'normal', percent: rounded, label: `${rounded}%` };
          this.callbacks.onProgress(this.current);
        } else if (this.hadActiveProgress) {
          this.hadActiveProgress = false;
          this.sawCarriageReturn = false;
          this.current = { state: 'completed', percent: 100, label: '100%' };
          this.callbacks.onProgress(this.current);
          this.callbacks.onCompleted('Task completed (100%)');
        }
      }
    }
  }

  public clear(): void {
    this.current = null;
    this.hadActiveProgress = false;
    this.sawCarriageReturn = false;
    this.lineTail = '';
    this.callbacks.onProgress(null);
  }
}
