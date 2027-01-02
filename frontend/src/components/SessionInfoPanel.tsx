import React from 'react';
import { useI18n } from '../i18n';
import { getBookmarkBadge } from '../store/useAppStore';
import type { Bookmark } from '../types';

interface SessionInfoPanelProps {
  /** Values stay blank when nothing is selected. */
  bookmark: Bookmark | null;
}

export const SessionInfoPanel: React.FC<SessionInfoPanelProps> = ({ bookmark }) => {
  const { t } = useI18n();
  const isLocal = bookmark?.protocol === 'local_pty';

  const rows: Array<[label: string, value: string]> = [
    [t('smColName'), bookmark?.name ?? ''],
    [
      t('smColHost'),
      (isLocal ? bookmark.host || bookmark.shell || '-' : bookmark?.host) ?? '',
    ],
    [t('smColUsername'), bookmark?.username ?? ''],
    [
      t('smColProtocol'),
      !bookmark ? '' : isLocal ? 'LOCAL' : getBookmarkBadge(bookmark),
    ],
    [t('smColPort'), String(bookmark?.port ?? '')],
    [t('sessionInfoNotes'), bookmark?.notes ?? ''],
  ];

  return (
    <dl className="session-info-panel" aria-label={t('sessionInfoTitle')}>
      {rows.map(([label, value]) => (
        <div key={label} className="session-info-row">
          <dt>{label}</dt>
          <dd title={value || undefined}>{value}</dd>
        </div>
      ))}
    </dl>
  );
};
