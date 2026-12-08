import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { DualSftpWindowApp } from './components/DualSftpWindowApp';
import { SftpWindowApp } from './components/SftpWindowApp';
import './styles/app.css';

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode');
const isSftpMode = mode === 'sftp';
const isDualSftpMode = mode === 'sftp-dual';
const sftpSessionId = Number(params.get('sessionId'));
const windowId = params.get('windowId');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isDualSftpMode && windowId ? (
      <DualSftpWindowApp windowId={windowId} />
    ) : isSftpMode && Number.isFinite(sftpSessionId) && sftpSessionId > 0 ? (
      <SftpWindowApp sessionId={sftpSessionId} />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
