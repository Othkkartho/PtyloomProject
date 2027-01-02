#include "PtyloomWindow.h"

#include <QCloseEvent>
#include <QWebChannel>
#include <QWebEnginePage>

#include "PtyloomApp.h"
#include "PtyloomWebView.h"
#include "QtBridgeObject.h"

PtyloomWindow::PtyloomWindow(PtyloomApp* app, const QString& label, const QUrl& url)
    : m_app(app),
      m_label(label),
      // Created first so that the page is destroyed before the channel and the bridge.
      m_view(new PtyloomWebView(app->profile(), this)),
      m_bridge(new QtBridgeObject(app, this)) {
  setAttribute(Qt::WA_DeleteOnClose);
  setCentralWidget(m_view);
  m_view->setBridge(m_bridge);

  auto* channel = new QWebChannel(this);
  channel->registerObject(QStringLiteral("ptyloomQt"), m_bridge);
  m_view->page()->setWebChannel(channel);
  connect(m_view, &QWebEngineView::renderProcessTerminated, this,
          [this](QWebEnginePage::RenderProcessTerminationStatus status) {
            if (status != QWebEnginePage::NormalTerminationStatus) {
              m_app->handleRendererCrash(this);
            }
          });
  m_view->load(url);
  m_view->setFocus();
}

void PtyloomWindow::bringToFront() {
  setWindowState(windowState() & ~Qt::WindowMinimized);
  show();
  raise();
  activateWindow();
}

void PtyloomWindow::reload() { m_view->reload(); }

bool PtyloomWindow::toggleFullscreen() {
  // Toggling only this flag restores a maximized window as maximized.
  const bool fullscreen = !isFullScreen();
  setWindowState(windowState().setFlag(Qt::WindowFullScreen, fullscreen));
  return fullscreen;
}

void PtyloomWindow::closeEvent(QCloseEvent* event) {
  if (!m_app->requestClose(this)) {
    event->ignore();
    return;
  }
  event->accept();
}
