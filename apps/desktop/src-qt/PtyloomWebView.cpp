#include "PtyloomWebView.h"

#include <QDesktopServices>
#include <QDir>
#include <QDropEvent>
#include <QJsonArray>
#include <QJsonDocument>
#include <QKeyEvent>
#include <QMimeData>
#include <QWebEngineNewWindowRequest>
#include <QWebEnginePage>
#include <QWebEngineSettings>

#include "QtBridgeObject.h"
#include "SchemeHandler.h"

namespace {

void openExternally(const QUrl& url) {
  if (url.scheme() == QLatin1StringView("http") || url.scheme() == QLatin1StringView("https")) {
    QDesktopServices::openUrl(url);
  }
}

/// Keeps the window on the app: remote content must never reach the bridge.
class AppPage : public QWebEnginePage {
 public:
  using QWebEnginePage::QWebEnginePage;

 protected:
  bool acceptNavigationRequest(const QUrl& url, NavigationType type, bool isMainFrame) override {
    if (SchemeHandler::isAppUrl(url)) return true;
    if (isMainFrame && type == NavigationTypeLinkClicked) openExternally(url);
    return false;
  }
};

QJsonArray localPaths(const QMimeData* mime) {
  QJsonArray paths;
  const QList<QUrl> urls = mime->urls();
  for (const QUrl& url : urls) {
    if (url.isLocalFile()) paths.append(QDir::toNativeSeparators(url.toLocalFile()));
  }
  return paths;
}

void acceptCopy(QDropEvent* event) {
  event->setDropAction(Qt::CopyAction);
  event->accept();
}

}  // namespace

PtyloomWebView::PtyloomWebView(QWebEngineProfile* profile, QWidget* parent)
    : QWebEngineView(parent) {
  auto* appPage = new AppPage(profile, this);
  appPage->setBackgroundColor(QColor(0x1a, 0x1b, 0x26));  // Avoids a white flash on load.
  appPage->settings()->setAttribute(QWebEngineSettings::JavascriptCanAccessClipboard, true);
  appPage->settings()->setAttribute(QWebEngineSettings::JavascriptCanPaste, true);
  connect(appPage, &QWebEnginePage::newWindowRequested, this,
          [](QWebEngineNewWindowRequest& request) { openExternally(request.requestedUrl()); });
  setPage(appPage);
}

void PtyloomWebView::dragEnterEvent(QDragEnterEvent* event) {
  m_draggingFiles = !localPaths(event->mimeData()).isEmpty();
  if (m_draggingFiles) {
    acceptCopy(event);
  } else {
    QWebEngineView::dragEnterEvent(event);
  }
}

void PtyloomWebView::dragMoveEvent(QDragMoveEvent* event) {
  if (m_draggingFiles) {
    acceptCopy(event);
  } else {
    QWebEngineView::dragMoveEvent(event);
  }
}

void PtyloomWebView::dragLeaveEvent(QDragLeaveEvent* event) {
  // Chromium never saw a file drag enter.
  if (!m_draggingFiles) QWebEngineView::dragLeaveEvent(event);
  m_draggingFiles = false;
}

void PtyloomWebView::dropEvent(QDropEvent* event) {
  if (!m_draggingFiles) {
    QWebEngineView::dropEvent(event);
    return;
  }
  m_draggingFiles = false;
  acceptCopy(event);
  const QByteArray json =
      QJsonDocument(localPaths(event->mimeData())).toJson(QJsonDocument::Compact);
  const QPointF position = event->position() / zoomFactor();
  if (m_bridge) {
    Q_EMIT m_bridge->nativeFileDrop(QString::fromUtf8(json), position.x(), position.y());
  }
}

#ifdef Q_OS_MACOS
void PtyloomWebView::keyPressEvent(QKeyEvent* event) {
  if (!handleClipboardKey(event)) QWebEngineView::keyPressEvent(event);
}

void PtyloomWebView::childEvent(QChildEvent* event) {
  // Keys go to the internal render widget, not to this view.
  if (event->added()) event->child()->installEventFilter(this);
  QWebEngineView::childEvent(event);
}

bool PtyloomWebView::eventFilter(QObject* watched, QEvent* event) {
  if (event->type() == QEvent::KeyPress && handleClipboardKey(static_cast<QKeyEvent*>(event))) {
    return true;
  }
  return QWebEngineView::eventFilter(watched, event);
}

bool PtyloomWebView::handleClipboardKey(QKeyEvent* event) {
  // Mac keyboards report Insert as Help. Qt maps Cmd to ControlModifier and Ctrl to MetaModifier.
  if (event->key() != Qt::Key_Insert && event->key() != Qt::Key_Help) return false;
  const Qt::KeyboardModifiers modifiers = event->modifiers() & ~Qt::KeypadModifier;
  QString action;
  if (modifiers == Qt::ControlModifier || modifiers == Qt::MetaModifier) {
    action = QStringLiteral("copy");
  } else if (modifiers == Qt::ShiftModifier) {
    action = QStringLiteral("paste");
  } else {
    return false;
  }
  event->accept();
  if (m_bridge) Q_EMIT m_bridge->clipboardShortcut(action);
  return true;
}
#endif
