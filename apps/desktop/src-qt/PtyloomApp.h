#pragma once

#include <ptyloom_bridge.h>

#include <QByteArray>
#include <QHash>
#include <QJsonObject>
#include <QList>
#include <QObject>
#include <QSize>
#include <QString>
#include <QUrlQuery>
#include <functional>
#include <memory>

class PtyloomWindow;
class QMenuBar;
class QWebEngineProfile;

/// Owns the Rust backend, the shared web profile and all windows. Lives on the GUI thread.
class PtyloomApp : public QObject {
  Q_OBJECT

 public:
  /// Called on the GUI thread. On failure, resultJson is a JSON string with the message.
  using ResponseHandler = std::function<void(bool ok, const QString& resultJson)>;

  explicit PtyloomApp(QObject* parent = nullptr);
  ~PtyloomApp() override;

  /// The directory earlier releases used, so existing data is kept.
  static QString appDataDir();

  /// Starts the backend and opens the main window. Returns false if the backend fails to start.
  bool start();

  QWebEngineProfile* profile() const { return m_profile; }
  PtyloomWindow* mainWindow() const;

  // Backend
  void invoke(const QString& method, const QString& paramsJson, ResponseHandler handler = {});
  void writeSessions(const QList<quint32>& sessionIds, const QByteArray& data);
  void ackSession(quint32 sessionId, size_t bytes);
  void setSessionOwner(quint32 sessionId, const QString& windowLabel);
  void broadcastBackendEvent(const QString& eventName, const QString& payloadJson);

  // Windows
  void openSessionManagerWindow();
  void openSettingsWindow();
  void openSftpWindow(const QJsonObject& meta);
  void openDualSftpWindow(const QJsonObject& meta);
  void registerDualSftpWindow(const QString& paramsJson, ResponseHandler handler);
  /// Returns whether the window may close, and if so stops tracking it.
  bool requestClose(PtyloomWindow* window);
  void handleRendererCrash(PtyloomWindow* window);

  // Exit
  void markFrontendReady(const PtyloomWindow* window);
  void confirmAppExit();

 private:
  // Called on backend threads.
  static void onEvent(const char* eventName, const char* payloadJson, void* userData);
  static void onStream(uint32_t sessionId, const uint8_t* data, size_t len, void* userData);
  static void onResponse(uint64_t reqId, int32_t ok, const char* resultJson, void* userData);

  void handleEvent(const QString& eventName, const QString& payloadJson);
  void handleStream(quint32 sessionId, const QString& dataBase64, size_t bytes);
  void applySettings(const QString& settingsJson);

  void createProfile();
  void openWindow(const QString& label, const QString& title, QSize size, QSize minimumSize,
                  const QUrlQuery& query = {});
  QString sessionManagerTitle() const;
  QString settingsTitle() const;

#ifdef Q_OS_MACOS
  void rebuildMenuBar(const QJsonObject& settings);
  void closeActiveSession();
  std::unique_ptr<QMenuBar> m_menuBar;
#endif

  PtyloomBridge* m_bridge = nullptr;
  QWebEngineProfile* m_profile = nullptr;
  QHash<QString, PtyloomWindow*> m_windows;  // By label.
  QHash<quint32, QString> m_sessionOwners;   // Session id to window label.
  QHash<quint64, ResponseHandler> m_pending;
  quint64 m_nextRequestId = 1;
  int m_dualSftpRemovals = 0;
  QList<std::function<void()>> m_afterDualSftpRemovals;
  bool m_korean = false;
  bool m_frontendReady = false;
  bool m_allowClose = false;
};
