#include <QApplication>
#include <QIcon>
#include <QMessageBox>

#include "PtyloomApp.h"
#include "SchemeHandler.h"

namespace {

void configureChromium() {
  constexpr char kVariable[] = "QTWEBENGINE_CHROMIUM_FLAGS";
  QByteArray flags =
      "--disable-extensions --disable-background-networking "
      "--disable-component-update --disable-sync --disable-spell-checking "
      "--js-flags=--max-old-space-size=512";
  // Chromium honors the last occurrence of a switch, so user flags go last.
  const QByteArray userFlags = qgetenv(kVariable).trimmed();
  if (!userFlags.isEmpty()) flags += ' ' + userFlags;
  qputenv(kVariable, flags);
}

}  // namespace

int main(int argc, char* argv[]) {
  // Both must happen before QApplication is constructed.
  configureChromium();
  SchemeHandler::registerScheme();

  QApplication qtApp(argc, argv);
  QCoreApplication::setApplicationName(QStringLiteral("Ptyloom"));
  QCoreApplication::setApplicationVersion(QStringLiteral(PTYLOOM_VERSION));
  // PtyloomApp quits when the main window closes.
  QApplication::setQuitOnLastWindowClosed(false);
#ifdef Q_OS_LINUX
  QApplication::setWindowIcon(QIcon(QStringLiteral(":/icon.png")));
#endif

  PtyloomApp app;
  if (!app.start()) {
    QMessageBox::critical(
        nullptr, QStringLiteral("Ptyloom Terminal"),
        QStringLiteral("Failed to open the application data in\n%1")
            .arg(PtyloomApp::appDataDir()));
    return 1;
  }
  return QApplication::exec();
}
