#include "QtBridgeObject.h"

#include <QClipboard>
#include <QDesktopServices>
#include <QDir>
#include <QFile>
#include <QFileDialog>
#include <QFileInfo>
#include <QGuiApplication>
#include <QHash>
#include <QJsonArray>
#include <QJsonDocument>
#include <QPointer>
#include <QUrl>
#include <utility>

#include "PtyloomApp.h"
#include "PtyloomWindow.h"

namespace {

QJsonObject parseObject(const QString& json) {
  return QJsonDocument::fromJson(json.toUtf8()).object();
}

QString toJson(const QJsonObject& object) {
  return QString::fromUtf8(QJsonDocument(object).toJson(QJsonDocument::Compact));
}

/// QJsonDocument only takes arrays and objects, so unwrap a one-element array.
QString toJson(const QJsonValue& value) {
  const QByteArray array = QJsonDocument(QJsonArray{value}).toJson(QJsonDocument::Compact);
  return QString::fromUtf8(array.sliced(1, array.size() - 2));
}

/// An empty path means that the dialog was canceled.
QJsonValue pathOrNull(const QString& path) {
  return path.isEmpty() ? QJsonValue(QJsonValue::Null)
                        : QJsonValue(QDir::toNativeSeparators(path));
}

/// Converts [{name, extensions}] to Qt's "Name (*.a *.b);;..." format.
QString nameFilters(const QJsonArray& filters) {
  QStringList result;
  for (const QJsonValue& filter : filters) {
    QStringList patterns;
    const QJsonArray extensions = filter[QStringLiteral("extensions")].toArray();
    for (const QJsonValue& extension : extensions) {
      patterns << QStringLiteral("*.") + extension.toString();
    }
    if (!patterns.isEmpty()) {
      result << QStringLiteral("%1 (%2)").arg(filter[QStringLiteral("name")].toString(),
                                              patterns.join(QLatin1Char(' ')));
    }
  }
  return result.join(QStringLiteral(";;"));
}

QString askSavePath(QWidget* parent, const QJsonObject& params) {
  return QFileDialog::getSaveFileName(
      parent, QString(), params[QStringLiteral("defaultFileName")].toString(),
      nameFilters(params[QStringLiteral("filters")].toArray()));
}

}  // namespace

QtBridgeObject::QtBridgeObject(PtyloomApp* app, PtyloomWindow* window)
    : QObject(window), m_app(app), m_window(window) {}

QtBridgeObject::HostMethod QtBridgeObject::findHostMethod(const QString& method) {
  static const QHash<QString, HostMethod> kMethods = {
      {QStringLiteral("open_session_manager_window"), &QtBridgeObject::openSessionManagerWindow},
      {QStringLiteral("open_settings_window"), &QtBridgeObject::openSettingsWindow},
      {QStringLiteral("open_sftp_window"), &QtBridgeObject::openSftpWindow},
      {QStringLiteral("open_dual_sftp_window"), &QtBridgeObject::openDualSftpWindow},
      {QStringLiteral("connect_bookmarks_from_window"),
       &QtBridgeObject::connectBookmarksFromWindow},
      {QStringLiteral("close_current_window"), &QtBridgeObject::closeCurrentWindow},
      {QStringLiteral("toggle_fullscreen"), &QtBridgeObject::toggleFullscreen},
      {QStringLiteral("is_fullscreen"), &QtBridgeObject::isFullscreen},
      {QStringLiteral("confirm_app_exit"), &QtBridgeObject::confirmAppExit},
      {QStringLiteral("clipboard_write_text"), &QtBridgeObject::clipboardWriteText},
      {QStringLiteral("clipboard_read_text"), &QtBridgeObject::clipboardReadText},
      {QStringLiteral("open_external_url"), &QtBridgeObject::openExternalUrl},
      {QStringLiteral("pick_upload_files"), &QtBridgeObject::pickUploadFiles},
      {QStringLiteral("pick_save_path"), &QtBridgeObject::pickSavePath},
      {QStringLiteral("save_file_with_dialog"), &QtBridgeObject::saveFileWithDialog},
      {QStringLiteral("pick_folder_path"), &QtBridgeObject::pickFolderPath},
      {QStringLiteral("pick_private_key_file"), &QtBridgeObject::pickPrivateKeyFile},
  };
  return kMethods.value(method, nullptr);
}

void QtBridgeObject::invoke(const QString& reqIdStr, const QString& method,
                            const QString& paramsJson) {
  const HostMethod hostMethod = findHostMethod(method);
  if (!hostMethod) {
    forward(reqIdStr, method, paramsJson);
    return;
  }
  // Queued because dialogs run a nested event loop, which must not start inside a
  // web channel message handler.
  QMetaObject::invokeMethod(
      this,
      [this, hostMethod, reqIdStr, params = parseObject(paramsJson)] {
        (this->*hostMethod)(reqIdStr, params);
      },
      Qt::QueuedConnection);
}

void QtBridgeObject::forward(const QString& reqId, const QString& method,
                             const QString& paramsJson) {
  m_app->invoke(method, paramsJson,
                [self = QPointer(this), reqId, method](bool ok, const QString& result) {
                  if (!self) return;
                  PtyloomApp* app = self->m_app;
                  if (method == QLatin1StringView("create_session")) {
                    if (ok) app->setSessionOwner(result.toUInt(), self->m_window->label());
                  } else if (method == QLatin1StringView("get_settings") ||
                             method == QLatin1StringView("get_master_password_status")) {
                    app->markFrontendReady(self->m_window);
                  }
                  Q_EMIT self->invokeResponse(reqId, ok, result);
                });
}

void QtBridgeObject::writeSession(quint32 sessionId, const QString& dataBase64) {
  m_app->writeSessions({sessionId}, QByteArray::fromBase64(dataBase64.toLatin1()));
}

void QtBridgeObject::broadcastSessions(const QVariantList& sessionIds,
                                       const QString& dataBase64) {
  QList<quint32> ids;
  ids.reserve(sessionIds.size());
  for (const QVariant& id : sessionIds) ids.append(id.toUInt());
  m_app->writeSessions(ids, QByteArray::fromBase64(dataBase64.toLatin1()));
}

void QtBridgeObject::ackSession(quint32 sessionId, quint32 bytes) {
  m_app->ackSession(sessionId, bytes);
}

// --- Windows ---

void QtBridgeObject::openSessionManagerWindow(const QString& reqId, const QJsonObject&) {
  whenUnlocked(reqId, [this, reqId] {
    m_app->openSessionManagerWindow();
    succeed(reqId);
  });
}

void QtBridgeObject::openSettingsWindow(const QString& reqId, const QJsonObject&) {
  whenUnlocked(reqId, [this, reqId] {
    m_app->openSettingsWindow();
    succeed(reqId);
  });
}

void QtBridgeObject::openSftpWindow(const QString& reqId, const QJsonObject& params) {
  m_app->invoke(QStringLiteral("register_sftp_window_meta"), toJson(params),
                [self = QPointer(this), reqId](bool ok, const QString& result) {
                  if (!self) return;
                  if (ok) self->m_app->openSftpWindow(parseObject(result));
                  Q_EMIT self->invokeResponse(reqId, ok, ok ? QStringLiteral("null") : result);
                });
}

void QtBridgeObject::openDualSftpWindow(const QString& reqId, const QJsonObject& params) {
  // If the window is already open, the backend emits dual-sftp-meta-updated itself.
  m_app->registerDualSftpWindow(
      toJson(params), [self = QPointer(this), reqId](bool ok, const QString& result) {
        if (!self) return;
        if (ok) self->m_app->openDualSftpWindow(parseObject(result));
        Q_EMIT self->invokeResponse(reqId, ok, ok ? QStringLiteral("null") : result);
      });
}

void QtBridgeObject::connectBookmarksFromWindow(const QString& reqId, const QJsonObject& params) {
  whenUnlocked(reqId, [this, reqId, ids = params[QStringLiteral("bookmarkIds")]] {
    if (PtyloomWindow* main = m_app->mainWindow()) {
      main->bringToFront();
      Q_EMIT main->bridge()->backendEvent(QStringLiteral("connect-bookmarks-requested"),
                                          toJson(ids));
    }
    succeed(reqId);
  });
}

void QtBridgeObject::closeCurrentWindow(const QString& reqId, const QJsonObject&) {
  succeed(reqId);
  m_window->close();
}

void QtBridgeObject::toggleFullscreen(const QString& reqId, const QJsonObject&) {
  succeed(reqId, m_window->toggleFullscreen());
}

void QtBridgeObject::isFullscreen(const QString& reqId, const QJsonObject&) {
  succeed(reqId, m_window->isFullScreen());
}

void QtBridgeObject::confirmAppExit(const QString& reqId, const QJsonObject&) {
  succeed(reqId);
  m_app->confirmAppExit();
}

// --- Desktop services ---

void QtBridgeObject::clipboardWriteText(const QString& reqId, const QJsonObject& params) {
  QGuiApplication::clipboard()->setText(params[QStringLiteral("text")].toString());
  succeed(reqId);
}

void QtBridgeObject::clipboardReadText(const QString& reqId, const QJsonObject&) {
  succeed(reqId, QGuiApplication::clipboard()->text());
}

void QtBridgeObject::openExternalUrl(const QString& reqId, const QJsonObject& params) {
  const QUrl url(params[QStringLiteral("url")].toString().trimmed());
  const QString scheme = url.scheme();
  if (!url.isValid() ||
      (scheme != QLatin1StringView("http") && scheme != QLatin1StringView("https"))) {
    fail(reqId, QStringLiteral("Only http:// and https:// URLs are allowed."));
  } else if (!QDesktopServices::openUrl(url)) {
    fail(reqId, QStringLiteral("Failed to open URL: %1").arg(url.toString()));
  } else {
    succeed(reqId);
  }
}

// --- File dialogs. The window may be destroyed while a dialog is open. ---

void QtBridgeObject::pickUploadFiles(const QString& reqId, const QJsonObject&) {
  const QPointer self(this);
  const QStringList paths = QFileDialog::getOpenFileNames(m_window);
  if (!self) return;
  QJsonArray files;
  for (const QString& path : paths) {
    const QFileInfo info(path);
    files.append(QJsonObject{
        {QStringLiteral("path"), QDir::toNativeSeparators(path)},
        {QStringLiteral("name"), info.fileName().normalized(QString::NormalizationForm_C)},
        {QStringLiteral("size"), info.isDir() ? 0 : info.size()},
        {QStringLiteral("is_dir"), info.isDir()},
    });
  }
  succeed(reqId, files);
}

void QtBridgeObject::pickSavePath(const QString& reqId, const QJsonObject& params) {
  const QPointer self(this);
  const QString path = askSavePath(m_window, params);
  if (self) succeed(reqId, pathOrNull(path));
}

void QtBridgeObject::saveFileWithDialog(const QString& reqId, const QJsonObject& params) {
  const auto content = QByteArray::fromBase64Encoding(
      params[QStringLiteral("contentBase64")].toString().toLatin1(),
      QByteArray::AbortOnBase64DecodingErrors);
  if (!params.contains(QStringLiteral("contentBase64")) || !content) {
    fail(reqId, QStringLiteral("Invalid parameters: contentBase64"));
    return;
  }
  const QPointer self(this);
  const QString path = askSavePath(m_window, params);
  if (!self) return;
  if (!path.isEmpty()) {
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(content.decoded) != content.decoded.size() ||
        !file.flush()) {
      fail(reqId, QStringLiteral("파일 저장 실패: %1").arg(file.errorString()));
      return;
    }
  }
  succeed(reqId, pathOrNull(path));
}

void QtBridgeObject::pickFolderPath(const QString& reqId, const QJsonObject&) {
  const QPointer self(this);
  const QString path = QFileDialog::getExistingDirectory(m_window);
  if (self) succeed(reqId, pathOrNull(path));
}

void QtBridgeObject::pickPrivateKeyFile(const QString& reqId, const QJsonObject&) {
  const QString sshDir = QDir::home().filePath(QStringLiteral(".ssh"));
  const QPointer self(this);
  const QString path = QFileDialog::getOpenFileName(
      m_window, QString(), QFileInfo(sshDir).isDir() ? sshDir : QString());
  if (self) succeed(reqId, pathOrNull(path));
}

// --- Responses ---

void QtBridgeObject::whenUnlocked(const QString& reqId, std::function<void()> action) {
  m_app->invoke(QStringLiteral("get_master_password_status"), QString(),
                [self = QPointer(this), reqId, action = std::move(action)](
                    bool ok, const QString& result) {
                  if (!self) return;
                  if (!ok) {
                    Q_EMIT self->invokeResponse(reqId, false, result);
                  } else if (!parseObject(result)[QStringLiteral("unlocked")].toBool()) {
                    self->fail(reqId, QStringLiteral("마스터 패스워드 잠금 해제가 필요합니다."));
                  } else {
                    action();
                  }
                });
}

void QtBridgeObject::succeed(const QString& reqId, const QJsonValue& result) {
  Q_EMIT invokeResponse(reqId, true, toJson(result));
}

void QtBridgeObject::fail(const QString& reqId, const QString& message) {
  Q_EMIT invokeResponse(reqId, false, toJson(QJsonValue(message)));
}
