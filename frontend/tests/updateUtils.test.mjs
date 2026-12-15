import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldShowUpdateNotification } from '../src/utils/updateUtils.ts';

test('shouldShowUpdateNotification shows only when update is downloadable and not dismissed', () => {
  assert.equal(shouldShowUpdateNotification(null, false), false);
  assert.equal(
    shouldShowUpdateNotification(
      {
        has_update: false,
        current_version: '0.8.3',
        latest_version: '0.8.3',
        release_notes: '',
        download_url: null,
        asset_name: null,
      },
      false
    ),
    false
  );
  assert.equal(
    shouldShowUpdateNotification(
      {
        has_update: true,
        current_version: '0.8.3',
        latest_version: '0.8.4',
        release_notes: 'Bug fixes',
        download_url: null,
        asset_name: null,
      },
      false
    ),
    false
  );
  const validUpdate = {
    has_update: true,
    current_version: '0.8.3',
    latest_version: '0.8.4',
    release_notes: 'Bug fixes',
    download_url: 'https://example.com/ptyloom.zip',
    asset_name: 'ptyloom-windows-x86_64.zip',
  };
  assert.equal(shouldShowUpdateNotification(validUpdate, false), true);
  assert.equal(shouldShowUpdateNotification(validUpdate, false, true), false);
  assert.equal(shouldShowUpdateNotification(validUpdate, true), false);
});
