import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { DualSftpWindowApp } from './components/DualSftpWindowApp';
import { SessionManagerWindowApp } from './components/SessionManagerWindowApp';
import { SettingsWindowApp } from './components/SettingsWindowApp';
import { SftpWindowApp } from './components/SftpWindowApp';
import './styles/app.css';

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode');
const isSftpMode = mode === 'sftp';
const isDualSftpMode = mode === 'sftp-dual';
const isSessionsMode = mode === 'sessions';
const isSettingsMode = mode === 'settings';
const sftpSessionId = Number(params.get('sessionId'));
const windowId = params.get('windowId');

// Suppress the default browser/WebView2 context menu on non-editable areas.
window.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented) return;
  const target = e.target as HTMLElement | null;
  if (!target) return;
  const editable = target.closest(
    'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea:not(.xterm-helper-textarea), [contenteditable="true"]'
  );
  if (!editable) {
    e.preventDefault();
  }
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isSettingsMode ? (
      <SettingsWindowApp />
    ) : isSessionsMode ? (
      <SessionManagerWindowApp />
    ) : isDualSftpMode && windowId ? (
      <DualSftpWindowApp windowId={windowId} />
    ) : isSftpMode && Number.isFinite(sftpSessionId) && sftpSessionId > 0 ? (
      <SftpWindowApp sessionId={sftpSessionId} />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
