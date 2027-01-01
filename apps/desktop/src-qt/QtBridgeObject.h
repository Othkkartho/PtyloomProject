#pragma once

#include <QJsonObject>
#include <QJsonValue>
#include <QObject>
#include <QString>
#include <QVariantList>
#include <functional>

class PtyloomApp;
class PtyloomWindow;

/// The frontend's `ptyloomQt` object. Every window has its own instance.
class QtBridgeObject : public QObject {
  Q_OBJECT

 public:
  QtBridgeObject(PtyloomApp* app, PtyloomWindow* window);

  /// Runs a method and answers with invokeResponse carrying the same reqIdStr.
  Q_INVOKABLE void invoke(const QString& reqIdStr, const QString& method,
                          const QString& paramsJson);

  // Session I/O without a response.
  Q_INVOKABLE void writeSession(quint32 sessionId, const QString& dataBase64);
  Q_INVOKABLE void broadcastSessions(const QVariantList& sessionIds, const QString& dataBase64);
  Q_INVOKABLE void ackSession(quint32 sessionId, quint32 bytes);

 Q_SIGNALS:
  void invokeResponse(const QString& reqIdStr, bool ok, const QString& resultJson);
  void backendEvent(const QString& eventName, const QString& payloadJson);
  /// Empty data marks the end of the stream.
  void sessionStream(quint32 sessionId, const QString& dataBase64);
  void nativeFileDrop(const QString& pathsJson, double x, double y);
  /// action is "copy" or "paste".
  void clipboardShortcut(const QString& action);

 private:
  using HostMethod = void (QtBridgeObject::*)(const QString& reqId, const QJsonObject& params);
  static HostMethod findHostMethod(const QString& method);

  void openSessionManagerWindow(const QString& reqId, const QJsonObject& params);
  void openSettingsWindow(const QString& reqId, const QJsonObject& params);
  void openSftpWindow(const QString& reqId, const QJsonObject& params);
  void openDualSftpWindow(const QString& reqId, const QJsonObject& params);
  void connectBookmarksFromWindow(const QString& reqId, const QJsonObject& params);
  void closeCurrentWindow(const QString& reqId, const QJsonObject& params);
  void toggleFullscreen(const QString& reqId, const QJsonObject& params);
  void isFullscreen(const QString& reqId, const QJsonObject& params);
  void confirmAppExit(const QString& reqId, const QJsonObject& params);
  void clipboardWriteText(const QString& reqId, const QJsonObject& params);
  void clipboardReadText(const QString& reqId, const QJsonObject& params);
  void openExternalUrl(const QString& reqId, const QJsonObject& params);
  void pickUploadFiles(const QString& reqId, const QJsonObject& params);
  void pickSavePath(const QString& reqId, const QJsonObject& params);
  void saveFileWithDialog(const QString& reqId, const QJsonObject& params);
  void pickFolderPath(const QString& reqId, const QJsonObject& params);
  void pickPrivateKeyFile(const QString& reqId, const QJsonObject& params);

  void forward(const QString& reqId, const QString& method, const QString& paramsJson);
  /// Runs action if the vault is unlocked; otherwise answers with an error.
  void whenUnlocked(const QString& reqId, std::function<void()> action);
  void succeed(const QString& reqId, const QJsonValue& result = QJsonValue::Null);
  void fail(const QString& reqId, const QString& message);

  PtyloomApp* m_app;
  PtyloomWindow* m_window;
};
