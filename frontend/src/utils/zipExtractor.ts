import type { ImportInputFile } from './sessionImporter.ts';

const SIG_LOCAL_FILE_HEADER = 0x04034b50;
const SIG_CENTRAL_DIR_HEADER = 0x02014b50;
const SIG_END_OF_CENTRAL_DIR = 0x06054b50;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8 = 0x0800;

function readUint16LE(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUint32LE(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

/**
 * Returns true if the buffer starts with a ZIP local file header or empty-archive EOCD signature.
 */
export function isZipBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

function isIgnoredArchiveEntry(path: string): boolean {
  const lower = path.toLowerCase();
  if (lower.startsWith('__macosx/') || lower.includes('/__macosx/')) {
    return true;
  }
  const segments = lower.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '..')) {
    return true;
  }
  const baseName = segments[segments.length - 1] ?? '';
  return (
    baseName === '.ds_store' ||
    baseName === 'desktop.ini' ||
    baseName === 'thumbs.db'
  );
}

function decodeEntryName(raw: Uint8Array, flags: number): string {
  if ((flags & FLAG_UTF8) !== 0) {
    return new TextDecoder('utf-8').decode(raw);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    try {
      return new TextDecoder('euc-kr').decode(raw);
    } catch {
      return new TextDecoder('utf-8').decode(raw);
    }
  }
}

async function inflateRawDeflate(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('DEFLATE decompression is not supported in this runtime.');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(copy);
      controller.close();
    },
  }).pipeThrough(
    new DecompressionStream('deflate-raw') as unknown as TransformStream<
      Uint8Array,
      Uint8Array
    >
  );
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (readUint32LE(view, i) === SIG_END_OF_CENTRAL_DIR) {
      return i;
    }
  }
  return -1;
}

/**
 * Extracts non-directory entries from a ZIP/XTS archive buffer.
 * Throws `Error('ENCRYPTED_ARCHIVE')` if any file entry is encrypted.
 */
export async function extractZipEntries(
  bytes: Uint8Array
): Promise<ImportInputFile[]> {
  if (bytes.length < 22) {
    throw new Error('Invalid ZIP archive: file too small.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: EOCD header not found.');
  }

  const totalEntries = readUint16LE(view, eocdOffset + 10);
  const centralDirOffset = readUint32LE(view, eocdOffset + 16);

  const results: ImportInputFile[] = [];
  let cdPos = centralDirOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cdPos + 46 > bytes.length) {
      throw new Error('Invalid ZIP archive: truncated central directory.');
    }
    if (readUint32LE(view, cdPos) !== SIG_CENTRAL_DIR_HEADER) {
      throw new Error('Invalid ZIP archive: invalid central directory header.');
    }

    const flags = readUint16LE(view, cdPos + 8);
    const method = readUint16LE(view, cdPos + 10);
    const compressedSize = readUint32LE(view, cdPos + 20);
    const nameLen = readUint16LE(view, cdPos + 28);
    const extraLen = readUint16LE(view, cdPos + 30);
    const commentLen = readUint16LE(view, cdPos + 32);
    const localHeaderOffset = readUint32LE(view, cdPos + 42);

    const nameStart = cdPos + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.length) {
      throw new Error('Invalid ZIP archive: truncated filename.');
    }
    const rawName = bytes.subarray(nameStart, nameEnd);
    const decodedName = decodeEntryName(rawName, flags)
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');

    cdPos = nameEnd + extraLen + commentLen;

    if (!decodedName || decodedName.endsWith('/')) {
      continue;
    }
    if ((flags & FLAG_ENCRYPTED) !== 0) {
      throw new Error('ENCRYPTED_ARCHIVE');
    }
    if (isIgnoredArchiveEntry(decodedName)) {
      continue;
    }

    if (localHeaderOffset + 30 > bytes.length) {
      throw new Error('Invalid ZIP archive: invalid local header offset.');
    }
    if (readUint32LE(view, localHeaderOffset) !== SIG_LOCAL_FILE_HEADER) {
      throw new Error('Invalid ZIP archive: invalid local file header.');
    }
    const localNameLen = readUint16LE(view, localHeaderOffset + 26);
    const localExtraLen = readUint16LE(view, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error('Invalid ZIP archive: truncated entry data.');
    }

    const compressed = bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === 0) {
      data = compressed.slice();
    } else if (method === 8) {
      data = await inflateRawDeflate(compressed);
    } else {
      throw new Error(`Unsupported ZIP compression method: ${method}`);
    }

    results.push({
      relativePath: decodedName,
      bytes: data,
    });
  }

  return results;
}

function stripUniformSessionsPrefix(
  entries: ImportInputFile[]
): ImportInputFile[] {
  if (entries.length === 0) return entries;
  const allUnderSessions = entries.every((entry) => {
    const lower = entry.relativePath.toLowerCase();
    return lower.startsWith('sessions/');
  });
  if (!allUnderSessions) return entries;
  return entries.map((entry) => ({
    ...entry,
    relativePath: entry.relativePath.slice('sessions/'.length),
  }));
}

/**
 * Expands any `.xts` / `.zip` archive inputs (or buffers starting with ZIP magic bytes)
 * into flat `ImportInputFile` entries while leaving regular files untouched.
 */
export async function expandArchiveImportFiles(
  files: ImportInputFile[]
): Promise<ImportInputFile[]> {
  const expanded: ImportInputFile[] = [];
  for (const file of files) {
    const lower = file.relativePath.toLowerCase();
    const looksLikeArchive =
      lower.endsWith('.xts') || lower.endsWith('.zip') || isZipBytes(file.bytes);
    if (!looksLikeArchive) {
      expanded.push(file);
      continue;
    }
    const entries = await extractZipEntries(file.bytes);
    expanded.push(...stripUniformSessionsPrefix(entries));
  }
  return expanded;
}
