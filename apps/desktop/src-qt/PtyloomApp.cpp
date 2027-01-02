#include "PtyloomApp.h"

#include <QApplication>
#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QMenuBar>
#include <QStandardPaths>
#include <QWebEngineProfile>
#include <QWebEngineScript>
#include <QWebEngineScriptCollection>
#include <utility>

#include "PtyloomWindow.h"
#include "QtBridgeObject.h"
#include "SchemeHandler.h"

namespace {

const QString kMainLabel = QStringLiteral("main");
const QString kSessionManagerLabel = QStringLiteral("session-manager");
const QString kSettingsLabel = QStringLiteral("settings");

// Defines window.__ptyloomQtReady, a promise for the QtBridgeObject.
constexpr char kBootstrapScript[] = R"js(
window.__ptyloomQtReady = new Promise(function (resolve) {
  function init() {
    if (typeof QWebChannel === 'undefined' || !window.qt || !window.qt.webChannelTransport) {
      setTimeout(init, 0);
      return;
    }
    new QWebChannel(window.qt.webChannelTransport, function (channel) {
      window.ptyloomQt = channel.objects.ptyloomQt;
      resolve(window.ptyloomQt);
    });
  }
  init();
});
)js";

QWebEngineScript documentScript(const QString& name, const QString& source) {
  QWebEngineScript script;
  script.setName(name);
  script.setSourceCode(source);
  script.setWorldId(QWebEngineScript::MainWorld);
  script.setInjectionPoint(QWebEngineScript::DocumentCreation);
  return script;
}

}  // namespace

PtyloomApp::PtyloomApp(QObject* parent) : QObject(parent) {}

PtyloomApp::~PtyloomApp() {
  // No callback runs after this returns; those already queued die with this object.
  ptyloom_bridge_shutdown(std::exchange(m_bridge, nullptr));
  // Pages must be gone before their profile, including those of windows just closed.
  qDeleteAll(std::exchange(m_windows, {}));
  QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
  delete m_profile;
}

QString PtyloomApp::appDataDir() {
  const QString identifier = QStringLiteral("dev.ptyloom.terminal");
#ifdef Q_OS_WIN
  // GenericDataLocation is %LOCALAPPDATA%, but the data lives in the roaming directory.
  const QString base = qEnvironmentVariable(
      "APPDATA", QDir::home().filePath(QStringLiteral("AppData/Roaming")));
#else
  const QString base = QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation);
#endif
  return QDir(base).filePath(identifier);
}

bool PtyloomApp::start() {
  const QString dataDir = appDataDir();
  if (!QDir().mkpath(dataDir)) return false;
  m_bridge = ptyloom_bridge_init(dataDir.toUtf8().constData(), &PtyloomApp::onEvent,
                                 &PtyloomApp::onStream, this);
  if (!m_bridge) return false;

  invoke(QStringLiteral("get_settings"), QString(), [this](bool ok, const QString& result) {
    applySettings(ok ? result : QString());
  });
  createProfile();
  openWindow(kMainLabel, QStringLiteral("Ptyloom Terminal"), {1280, 820}, {800, 540});
  return true;
}

void PtyloomApp::createProfile() {
  // Off the record: the frontend keeps all its state in the backend.
  m_profile = new QWebEngineProfile(this);
  m_profile->setHttpCacheType(QWebEngineProfile::MemoryHttpCache);
  m_profile->setHttpCacheMaximumSize(8 * 1024 * 1024);
  m_profile->installUrlSchemeHandler("ptyloom", new SchemeHandler(m_profile));

  QFile channelScript(QStringLiteral(":/qtwebchannel/qwebchannel.js"));
  if (!channelScript.open(QIODevice::ReadOnly)) qFatal("qwebchannel.js is missing");
  m_profile->scripts()->insert({
      documentScript(QStringLiteral("qwebchannel"), QString::fromUtf8(channelScript.readAll())),
      documentScript(QStringLiteral("ptyloom-bootstrap"), QString::fromUtf8(kBootstrapScript)),
  });
}

PtyloomWindow* PtyloomApp::mainWindow() const { return m_windows.value(kMainLabel); }

// --- Backend ---

void PtyloomApp::invoke(const QString& method, const QString& paramsJson,
                        ResponseHandler handler) {
  if (!m_bridge) return;
  const quint64 reqId = m_nextRequestId++;
  m_pending.insert(reqId, std::move(handler));
  ptyloom_bridge_invoke_async(m_bridge, reqId, method.toUtf8().constData(),
                              paramsJson.toUtf8().constData(), &PtyloomApp::onResponse, this);
}

void PtyloomApp::writeSessions(const QList<quint32>& sessionIds, const QByteArray& data) {
  if (!m_bridge) return;
  const auto* bytes = reinterpret_cast<const uint8_t*>(data.constData());
  const auto size = static_cast<size_t>(data.size());
  if (sessionIds.size() == 1) {
    ptyloom_bridge_write_session(m_bridge, sessionIds.first(), bytes, size);
  } else {
    ptyloom_bridge_broadcast_sessions(m_bridge, sessionIds.constData(),
                                      static_cast<size_t>(sessionIds.size()), bytes, size);
  }
}

void PtyloomApp::ackSession(quint32 sessionId, size_t bytes) {
  if (m_bridge) ptyloom_bridge_ack_session(m_bridge, sessionId, bytes);
}

void PtyloomApp::setSessionOwner(quint32 sessionId, const QString& windowLabel) {
  m_sessionOwners.insert(sessionId, windowLabel);
}

void PtyloomApp::onEvent(const char* eventName, const char* payloadJson, void* userData) {
  auto* app = static_cast<PtyloomApp*>(userData);
  QMetaObject::invokeMethod(
      app,
      [app, name = QString::fromUtf8(eventName), payload = QString::fromUtf8(payloadJson)] {
        app->handleEvent(name, payload);
      },
      Qt::QueuedConnection);
}

void PtyloomApp::onStream(uint32_t sessionId, const uint8_t* data, size_t len, void* userData) {
  auto* app = static_cast<PtyloomApp*>(userData);
  const auto bytes = QByteArray::fromRawData(reinterpret_cast<const char*>(data),
                                             static_cast<qsizetype>(len));
  // Encoding copies the data, and does so off the GUI thread.
  QMetaObject::invokeMethod(
      app,
      [app, sessionId, len, base64 = QString::fromLatin1(bytes.toBase64())] {
        app->handleStream(sessionId, base64, len);
      },
      Qt::QueuedConnection);
}

void PtyloomApp::onResponse(uint64_t reqId, int32_t ok, const char* resultJson, void* userData) {
  auto* app = static_cast<PtyloomApp*>(userData);
  QMetaObject::invokeMethod(
      app,
      [app, reqId, ok, result = QString::fromUtf8(resultJson)] {
        if (const ResponseHandler handler = app->m_pending.take(reqId)) handler(ok != 0, result);
      },
      Qt::QueuedConnection);
}

void PtyloomApp::handleEvent(const QString& eventName, const QString& payloadJson) {
  if (eventName == QLatin1StringView("app-update-exit-requested")) {
    confirmAppExit();
    return;
  }
  // Emitted after every successful save, whichever window or method caused it.
  if (eventName == QLatin1StringView("settings-updated")) applySettings(payloadJson);
  broadcastBackendEvent(eventName, payloadJson);
}

void PtyloomApp::broadcastBackendEvent(const QString& eventName, const QString& payloadJson) {
  for (PtyloomWindow* window : std::as_const(m_windows)) {
    Q_EMIT window->bridge()->backendEvent(eventName, payloadJson);
  }
}

void PtyloomApp::handleStream(quint32 sessionId, const QString& dataBase64, size_t bytes) {
  PtyloomWindow* window = m_windows.value(m_sessionOwners.value(sessionId, kMainLabel));
  if (!window) window = mainWindow();
  if (window) {
    // The frontend acknowledges the bytes once the terminal has processed them.
    Q_EMIT window->bridge()->sessionStream(sessionId, dataBase64);
  } else {
    ackSession(sessionId, bytes);
  }
  if (bytes == 0) m_sessionOwners.remove(sessionId);
}

void PtyloomApp::applySettings(const QString& settingsJson) {
  const QJsonObject settings = QJsonDocument::fromJson(settingsJson.toUtf8()).object();
  m_korean = settings[QStringLiteral("language")].toString() == QLatin1StringView("ko");
  if (auto* window = m_windows.value(kSessionManagerLabel)) {
    window->setWindowTitle(sessionManagerTitle());
  }
  if (auto* window = m_windows.value(kSettingsLabel)) window->setWindowTitle(settingsTitle());
#ifdef Q_OS_MACOS
  rebuildMenuBar(settings);
#endif
}

// --- Windows ---

QString PtyloomApp::sessionManagerTitle() const {
  return m_korean ? QStringLiteral("Ptyloom — 세션 관리")
                  : QStringLiteral("Ptyloom — Session Manager");
}

QString PtyloomApp::settingsTitle() const {
  return m_korean ? QStringLiteral("Ptyloom — 터미널 설정")
                  : QStringLiteral("Ptyloom — Terminal Settings");
}

void PtyloomApp::openWindow(const QString& label, const QString& title, QSize size,
                            QSize minimumSize, const QUrlQuery& query) {
  PtyloomWindow*& window = m_windows[label];
  if (!window) {
    QUrl url(QStringLiteral("ptyloom://app/index.html"));
    url.setQuery(query);
    window = new PtyloomWindow(this, label, url);
    window->setMinimumSize(minimumSize);
    window->resize(size);
  }
  window->setWindowTitle(title);
  window->bringToFront();
}

void PtyloomApp::openSessionManagerWindow() {
  openWindow(kSessionManagerLabel, sessionManagerTitle(), {980, 640}, {700, 440},
             {{QStringLiteral("mode"), QStringLiteral("sessions")}});
}

void PtyloomApp::openSettingsWindow() {
  openWindow(kSettingsLabel, settingsTitle(), {940, 680}, {720, 500},
             {{QStringLiteral("mode"), QStringLiteral("settings")}});
}

void PtyloomApp::openSftpWindow(const QJsonObject& meta) {
  const QString id = QString::number(meta[QStringLiteral("session_id")].toInteger());
  openWindow(QStringLiteral("sftp-") + id,
             QStringLiteral("SFTP — ") + meta[QStringLiteral("title")].toString(), {900, 600},
             {520, 380},
             {{QStringLiteral("mode"), QStringLiteral("sftp")},
              {QStringLiteral("sessionId"), id}});
}

void PtyloomApp::openDualSftpWindow(const QJsonObject& meta) {
  const QString label = meta[QStringLiteral("window_id")].toString();
  openWindow(label, QStringLiteral("SFTP — ") + meta[QStringLiteral("bookmark_name")].toString(),
             {1160, 760}, {760, 520},
             {{QStringLiteral("mode"), QStringLiteral("sftp-dual")},
              {QStringLiteral("windowId"), label}});
}

void PtyloomApp::registerDualSftpWindow(const QString& paramsJson, ResponseHandler handler) {
  auto registerWindow = [this, paramsJson, handler = std::move(handler)] {
    invoke(QStringLiteral("register_dual_sftp_window_meta"), paramsJson, handler);
  };
  // The backend runs both methods concurrently. A removal still in progress could otherwise
  // delete the new registration when a window is reopened right after closing.
  if (m_dualSftpRemovals > 0) {
    m_afterDualSftpRemovals.append(std::move(registerWindow));
  } else {
    registerWindow();
  }
}

bool PtyloomApp::requestClose(PtyloomWindow* window) {
  const QString label = window->label();
  if (label == kMainLabel) {
    if (m_frontendReady && !m_allowClose) {
      Q_EMIT window->bridge()->backendEvent(QStringLiteral("app-close-requested"),
                                            QStringLiteral("null"));
      return false;
    }
    confirmAppExit();
  }
  if (m_windows.value(label) != window) return true;
  m_windows.remove(label);
  if (label.startsWith(QLatin1StringView("sftp-dual-"))) {
    ++m_dualSftpRemovals;
    const QJsonObject params{{QStringLiteral("windowId"), label}};
    invoke(QStringLiteral("remove_dual_sftp_window_meta"),
           QString::fromUtf8(QJsonDocument(params).toJson(QJsonDocument::Compact)),
           [this](bool, const QString&) {
             if (--m_dualSftpRemovals > 0) return;
             const auto actions = std::exchange(m_afterDualSftpRemovals, {});
             for (const auto& action : actions) action();
           });
  }
  return true;
}

void PtyloomApp::handleRendererCrash(PtyloomWindow* window) {
  qWarning("Renderer of window %s terminated unexpectedly", qUtf8Printable(window->label()));
  if (window->label() != kMainLabel) {
    window->close();
  } else if (std::exchange(m_frontendReady, false)) {
    // A page that crashes before it is ready is not reloaded, which avoids a loop. The window
    // can then be closed, because nothing is left to answer app-close-requested.
    window->reload();
  }
}

// --- Exit ---

void PtyloomApp::markFrontendReady(const PtyloomWindow* window) {
  if (window->label() == kMainLabel) m_frontendReady = true;
}

void PtyloomApp::confirmAppExit() {
  m_allowClose = true;
  // The destructor deletes the windows; closing sessions may take a moment before that.
  for (PtyloomWindow* window : std::as_const(m_windows)) window->hide();
  QCoreApplication::exit(0);
}

// --- macOS menu bar ---

#ifdef Q_OS_MACOS
namespace {

QKeySequence menuShortcut(const QJsonObject& settings, const char* action, const char* fallback) {
  if (!action) return {};
  const QJsonValue configured =
      settings[QStringLiteral("shortcuts")][QLatin1StringView(action)];
  QStringList keys = configured.toString(QString::fromLatin1(fallback))
                         .trimmed()
                         .split(QLatin1Char('+'));
  for (QString& key : keys) {
    key = key.trimmed();
    // Qt shows Ctrl as Cmd on macOS, and calls the main Enter key Return.
    if (key.compare(QLatin1StringView("cmd"), Qt::CaseInsensitive) == 0) {
      key = QStringLiteral("Ctrl");
    } else if (key.compare(QLatin1StringView("enter"), Qt::CaseInsensitive) == 0) {
      key = QStringLiteral("Return");
    }
  }
  return QKeySequence(keys.join(QLatin1Char('+')), QKeySequence::PortableText);
}

}  // namespace

void PtyloomApp::rebuildMenuBar(const QJsonObject& settings) {
  m_menuBar = std::make_unique<QMenuBar>();

  const auto text = [this](const char* ko, const char* en) {
    return QString::fromUtf8(m_korean ? ko : en);
  };
  const auto add = [&](QMenu* menu, const char* ko, const char* en, const char* event,
                       const char* shortcut = nullptr, const char* fallback = nullptr) {
    QAction* action = menu->addAction(text(ko, en));
    action->setMenuRole(QAction::NoRole);  // Keeps "Settings" and "About" in this menu.
    action->setShortcut(menuShortcut(settings, shortcut, fallback));
    connect(action, &QAction::triggered, this, [this, name = QString::fromLatin1(event)] {
      broadcastBackendEvent(name, QStringLiteral("null"));
    });
    return action;
  };
  const auto addCheck = [&](QMenu* menu, const char* ko, const char* en, const char* event,
                            bool checked) {
    QAction* action = add(menu, ko, en, event);
    action->setCheckable(true);
    action->setChecked(checked);
  };

  QMenu* view = m_menuBar->addMenu(text("보기", "View"));
  add(view, "좌측 사이드바 토글", "Toggle Left Sidebar", "toggle-left-sidebar",
      "toggle_left_sidebar", "Ctrl+B");
  add(view, "우측 사이드바 토글", "Toggle Right Sidebar", "toggle-right-sidebar",
      "toggle_right_sidebar", "Ctrl+Alt+B");
  add(view, "하단 패널 토글", "Toggle Bottom Panel", "toggle-bottom-panel",
      "toggle_bottom_panel", "Ctrl+J");
  view->addSeparator();
  addCheck(view, "상태 표시줄", "Status Bar", "toggle-status-bar",
           settings[QStringLiteral("show_status_bar")].toBool(true));
  addCheck(view, "빠른 명령 바", "Quick Command Bar", "toggle-quick-command-bar",
           settings[QStringLiteral("show_quick_command_bar")].toBool());
  add(view, "전체 화면", "Fullscreen", "toggle-fullscreen", "toggle_fullscreen", "Alt+Enter");
  view->addSeparator();
  add(view, "세션 북마크", "Session Bookmarks", "toggle-view-bookmarks", "toggle_bookmarks",
      "Ctrl+Shift+B");
  add(view, "빠른 명령", "Quick Commands", "toggle-view-quick-commands",
      "toggle_quick_commands", "Ctrl+Shift+Q");
  add(view, "Broadcast 입력", "Broadcast Input", "toggle-view-broadcast", "toggle_broadcast",
      "Ctrl+Shift+M");
  add(view, "현재 세션 SFTP 열기", "Open SFTP for Active Session", "open-active-sftp",
      "open_sftp", "Ctrl+Shift+S");
  view->addSeparator();
  add(view, "글자 크기 확대", "Increase Font Size", "font-size-increase", "font_size_increase",
      "Ctrl+=");
  add(view, "글자 크기 축소", "Decrease Font Size", "font-size-decrease", "font_size_decrease",
      "Ctrl+-");
  add(view, "글자 크기 초기화", "Reset Font Size", "font-size-reset", "font_size_reset",
      "Ctrl+0");
  view->addSeparator();
  add(view, "세션 관리", "Session Manager", "open-session-manager", "open_session_manager",
      "Ctrl+O");
  add(view, "간편 연결", "Quick Connect", "open-quick-ssh", "quick_connect", "Ctrl+Shift+E");
  add(view, "현재 세션을 북마크에 저장", "Save Current Session to Bookmarks",
      "save-bookmark-from-pane", "save_bookmark", "Ctrl+Shift+D");
  view->addSeparator();
  QAction* closeSession = view->addAction(text("세션 닫기", "Close Session"));
  closeSession->setMenuRole(QAction::NoRole);
  closeSession->setShortcut(menuShortcut(settings, "close_session", "Ctrl+W"));
  connect(closeSession, &QAction::triggered, this, &PtyloomApp::closeActiveSession);

  QMenu* help = m_menuBar->addMenu(text("도움말", "Help"));
  add(help, "사용자 매뉴얼 (F1)", "User Manual (F1)", "open-user-manual", "manual", "F1");
  add(help, "터미널 설정", "Terminal Settings", "open-settings", "open_settings", "Ctrl+,");
  help->addSeparator();
  add(help, "소프트웨어 정보", "About Ptyloom", "open-about");
}

void PtyloomApp::closeActiveSession() {
  auto* active = qobject_cast<PtyloomWindow*>(QApplication::activeWindow());
  if (active && active->label() != kMainLabel) {
    active->close();
  } else if (PtyloomWindow* main = mainWindow()) {
    Q_EMIT main->bridge()->backendEvent(QStringLiteral("close-active-session"),
                                        QStringLiteral("null"));
  }
}
#endif
