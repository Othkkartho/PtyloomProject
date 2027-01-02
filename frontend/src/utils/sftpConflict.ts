/**
 * SFTP duplicate upload resolution actions and filename deduplication helpers.
 */

export type SftpConflictAction = 'overwrite' | 'rename' | 'skip';

/**
 * Checks whether `fileName` already exists in the destination directory entry set.
 */
export function hasDuplicateEntryName(
  fileName: string,
  existingNames: ReadonlySet<string>
): boolean {
  return existingNames.has(fileName);
}

/**
 * Generates a unique filename by appending ` (1)`, ` (2)`, ... before the extension
 * (e.g. `report.txt` -> `report (1).txt`, `README` -> `README (1)`, `.env` -> `.env (1)`).
 */
export function generateUniqueFileName(
  originalName: string,
  existingNames: ReadonlySet<string>
): string {
  const lastDot = originalName.lastIndexOf('.');
  // Treat dotfiles like `.env` without another dot as extensionless so the suffix goes at the end.
  const hasExt = lastDot > 0 && lastDot < originalName.length - 1;
  const stem = hasExt ? originalName.slice(0, lastDot) : originalName;
  const ext = hasExt ? originalName.slice(lastDot) : '';

  let counter = 1;
  while (true) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!existingNames.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }
}
