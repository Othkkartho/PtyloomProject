#pragma once

#include <QWebEngineView>

class QWebEngineProfile;
class QtBridgeObject;

/// Web view that hands dropped local files to the frontend as paths.
class PtyloomWebView : public QWebEngineView {
  Q_OBJECT

 public:
  explicit PtyloomWebView(QWebEngineProfile* profile, QWidget* parent = nullptr);

  void setBridge(QtBridgeObject* bridge) { m_bridge = bridge; }

 protected:
  void dragEnterEvent(QDragEnterEvent* event) override;
  void dragMoveEvent(QDragMoveEvent* event) override;
  void dragLeaveEvent(QDragLeaveEvent* event) override;
  void dropEvent(QDropEvent* event) override;
#ifdef Q_OS_MACOS
  void keyPressEvent(QKeyEvent* event) override;
  void childEvent(QChildEvent* event) override;
  bool eventFilter(QObject* watched, QEvent* event) override;
#endif

 private:
#ifdef Q_OS_MACOS
  bool handleClipboardKey(QKeyEvent* event);
#endif

  QtBridgeObject* m_bridge = nullptr;
  bool m_draggingFiles = false;
};
