import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { SftpWindowApp } from './components/SftpWindowApp';
import './styles/app.css';

const params = new URLSearchParams(window.location.search);
const isSftpMode = params.get('mode') === 'sftp';
const sftpSessionId = Number(params.get('sessionId'));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isSftpMode && Number.isFinite(sftpSessionId) && sftpSessionId > 0 ? (
      <SftpWindowApp sessionId={sftpSessionId} />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
