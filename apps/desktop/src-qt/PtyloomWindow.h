#pragma once

#include <QMainWindow>
#include <QString>
#include <QUrl>

class PtyloomApp;
class PtyloomWebView;
class QtBridgeObject;

/// Top-level window showing one frontend page with its own bridge object.
class PtyloomWindow : public QMainWindow {
  Q_OBJECT

 public:
  PtyloomWindow(PtyloomApp* app, const QString& label, const QUrl& url);

  const QString& label() const { return m_label; }
  QtBridgeObject* bridge() const { return m_bridge; }

  void bringToFront();
  void reload();
  /// Returns whether the window is fullscreen afterwards.
  bool toggleFullscreen();

 protected:
  void closeEvent(QCloseEvent* event) override;

 private:
  PtyloomApp* m_app;
  QString m_label;
  PtyloomWebView* m_view;
  QtBridgeObject* m_bridge;
};
