import type { UpdateCheckResult } from '../types';

/**
 * Returns true when an update notification toast should be displayed to the user.
 */
export function shouldShowUpdateNotification(
  update: UpdateCheckResult | null | undefined,
  dismissed: boolean,
  isStoreManaged = false
): boolean {
  if (isStoreManaged || !update || dismissed) return false;
  return Boolean(
    update.has_update && update.download_url && update.asset_name
  );
}
