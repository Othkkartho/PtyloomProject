/**
 * Decodes escape sequences (`\n`, `\r`, `\t`, `\xNN`, `\\`) in a quick command string.
 */
export function decodeQuickCommandPayload(command: string, sendEnter: boolean): string {
  let out = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === '\\' && i + 1 < command.length) {
      const next = command[i + 1];
      if (next === 'n') {
        out += '\n';
        i += 1;
        continue;
      }
      if (next === 'r') {
        out += '\r';
        i += 1;
        continue;
      }
      if (next === 't') {
        out += '\t';
        i += 1;
        continue;
      }
      if (next === '\\') {
        out += '\\';
        i += 1;
        continue;
      }
      if (next === 'x' && i + 3 < command.length) {
        const hex = command.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 3;
          continue;
        }
      }
    }
    out += ch;
  }
  if (sendEnter && !out.endsWith('\r') && !out.endsWith('\n')) {
    out += '\r';
  }
  return out;
}
