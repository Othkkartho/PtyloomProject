#pragma once

#include <QString>
#include <QUrl>
#include <QWebEngineUrlSchemeHandler>

/// Serves the built frontend at ptyloom://app/.
class SchemeHandler : public QWebEngineUrlSchemeHandler {
  Q_OBJECT

 public:
  explicit SchemeHandler(QObject* parent = nullptr);

  /// Must be called before QApplication is constructed.
  static void registerScheme();
  static bool isAppUrl(const QUrl& url);

  void requestStarted(QWebEngineUrlRequestJob* job) override;

 private:
  /// Returns the file for a URL path, or an empty string if it is not allowed.
  QString resolve(const QString& urlPath) const;

  QString m_root;
};
