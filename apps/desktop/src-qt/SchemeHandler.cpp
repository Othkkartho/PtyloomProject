#include "SchemeHandler.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QHash>
#include <QWebEngineUrlRequestJob>
#include <QWebEngineUrlScheme>

namespace {

constexpr char kScheme[] = "ptyloom";

QString findDistDir() {
  const QString configured = qEnvironmentVariable("PTYLOOM_DIST_DIR");
  if (!configured.isEmpty()) return configured;

  const QDir exeDir(QCoreApplication::applicationDirPath());
  const QStringList candidates = {
      QStringLiteral("resources/dist"),
#ifdef Q_OS_MACOS
      QStringLiteral("../Resources/dist"),
#endif
  };
  for (const QString& candidate : candidates) {
    if (exeDir.exists(candidate)) return exeDir.filePath(candidate);
  }
  return exeDir.filePath(QStringLiteral("../../frontend/dist"));
}

QByteArray mimeType(const QString& suffix) {
  static const QHash<QString, QByteArray> kTypes = {
      {QStringLiteral("html"), "text/html"},
      {QStringLiteral("js"), "application/javascript"},
      {QStringLiteral("mjs"), "application/javascript"},
      {QStringLiteral("css"), "text/css"},
      {QStringLiteral("json"), "application/json"},
      {QStringLiteral("map"), "application/json"},
      {QStringLiteral("wasm"), "application/wasm"},
      {QStringLiteral("txt"), "text/plain"},
      {QStringLiteral("png"), "image/png"},
      {QStringLiteral("jpg"), "image/jpeg"},
      {QStringLiteral("jpeg"), "image/jpeg"},
      {QStringLiteral("gif"), "image/gif"},
      {QStringLiteral("webp"), "image/webp"},
      {QStringLiteral("svg"), "image/svg+xml"},
      {QStringLiteral("ico"), "image/x-icon"},
      {QStringLiteral("woff2"), "font/woff2"},
      {QStringLiteral("woff"), "font/woff"},
      {QStringLiteral("ttf"), "font/ttf"},
      {QStringLiteral("otf"), "font/otf"},
  };
  return kTypes.value(suffix.toLower(), "application/octet-stream");
}

}  // namespace

SchemeHandler::SchemeHandler(QObject* parent)
    : QWebEngineUrlSchemeHandler(parent),
      m_root(QFileInfo(findDistDir()).canonicalFilePath()) {
  if (m_root.isEmpty()) qWarning("Frontend files not found; set PTYLOOM_DIST_DIR");
}

void SchemeHandler::registerScheme() {
  QWebEngineUrlScheme scheme(kScheme);
  scheme.setSyntax(QWebEngineUrlScheme::Syntax::Host);
  scheme.setFlags(QWebEngineUrlScheme::SecureScheme | QWebEngineUrlScheme::LocalScheme |
                  QWebEngineUrlScheme::LocalAccessAllowed |
                  QWebEngineUrlScheme::CorsEnabled | QWebEngineUrlScheme::FetchApiAllowed);
  QWebEngineUrlScheme::registerScheme(scheme);
}

bool SchemeHandler::isAppUrl(const QUrl& url) {
  return url.scheme() == QLatin1StringView(kScheme) && url.host() == QLatin1StringView("app");
}

void SchemeHandler::requestStarted(QWebEngineUrlRequestJob* job) {
  if (job->requestMethod() != "GET" || !isAppUrl(job->requestUrl())) {
    job->fail(QWebEngineUrlRequestJob::RequestDenied);
    return;
  }
  const QString path = resolve(job->requestUrl().path(QUrl::FullyDecoded));
  auto* file = new QFile(path, job);
  if (path.isEmpty() || !file->open(QIODevice::ReadOnly)) {
    job->fail(QWebEngineUrlRequestJob::UrlNotFound);
    return;
  }
  job->reply(mimeType(QFileInfo(path).suffix()), file);
}

QString SchemeHandler::resolve(const QString& urlPath) const {
  if (m_root.isEmpty() || urlPath.contains(QLatin1Char('\\')) ||
      urlPath.split(QLatin1Char('/')).contains(QLatin1StringView(".."))) {
    return {};
  }
  const bool isRoute = QFileInfo(urlPath).suffix().isEmpty();
  const QFileInfo file(m_root + (isRoute ? QStringLiteral("/index.html") : urlPath));
  // The canonical path also rules out symlinks that leave the root.
  const QString canonical = file.canonicalFilePath();
  return file.isFile() && canonical.startsWith(m_root + QLatin1Char('/')) ? canonical
                                                                          : QString();
}
