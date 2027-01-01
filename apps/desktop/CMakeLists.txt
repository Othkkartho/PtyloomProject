cmake_minimum_required(VERSION 3.21)
project(PtyloomDesktop VERSION 0.12.0 LANGUAGES CXX)

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

if(MSVC)
  # Rust's MSVC staticlib always uses the release DLL CRT (/MD), so every
  # configuration does too. The debug Qt DLLs need /MDd; link the release ones.
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreadedDLL")
  set(CMAKE_MAP_IMPORTED_CONFIG_DEBUG RelWithDebInfo Release)
endif()

# LGPLv3 modules only, linked dynamically. Never add a GPL-only Qt module.
find_package(Qt6 REQUIRED COMPONENTS
  Core Gui Widgets Network WebChannel WebEngineCore WebEngineWidgets)

# --- Rust backend (cargo build [--release] -p ptyloom-bridge) ---
if(CMAKE_BUILD_TYPE MATCHES "^(Release|RelWithDebInfo)$")
  set(_default_rust_profile release)
else()
  set(_default_rust_profile debug)
endif()
set(PTYLOOM_RUST_PROFILE "${_default_rust_profile}" CACHE STRING
  "Cargo target subdirectory that holds the ptyloom_bridge static library")
set(PTYLOOM_BRIDGE_LIB_DIR "" CACHE PATH
  "Directory of the ptyloom_bridge static library (overrides PTYLOOM_RUST_PROFILE)")

set(_repo_root "${CMAKE_SOURCE_DIR}/../..")
if(PTYLOOM_BRIDGE_LIB_DIR)
  set(_bridge_dir "${PTYLOOM_BRIDGE_LIB_DIR}")
else()
  set(_bridge_dir "${_repo_root}/target/${PTYLOOM_RUST_PROFILE}")
endif()
get_filename_component(_bridge_lib
  "${_bridge_dir}/${CMAKE_STATIC_LIBRARY_PREFIX}ptyloom_bridge${CMAKE_STATIC_LIBRARY_SUFFIX}"
  ABSOLUTE)
if(NOT EXISTS "${_bridge_lib}")
  message(FATAL_ERROR "${_bridge_lib} not found. Run `cargo build -p ptyloom-bridge` "
    "(with --release for release builds) or set PTYLOOM_BRIDGE_LIB_DIR.")
endif()

# --- Desktop host ---
add_executable(ptyloom-desktop WIN32
  src-qt/main.cpp
  src-qt/PtyloomApp.cpp
  src-qt/PtyloomApp.h
  src-qt/PtyloomWebView.cpp
  src-qt/PtyloomWebView.h
  src-qt/PtyloomWindow.cpp
  src-qt/PtyloomWindow.h
  src-qt/QtBridgeObject.cpp
  src-qt/QtBridgeObject.h
  src-qt/SchemeHandler.cpp
  src-qt/SchemeHandler.h
)
target_include_directories(ptyloom-desktop PRIVATE
  "${_repo_root}/crates/ptyloom-bridge/include")
target_compile_definitions(ptyloom-desktop PRIVATE
  PTYLOOM_VERSION="${PROJECT_VERSION}" QT_NO_CAST_FROM_ASCII QT_NO_KEYWORDS)
target_link_libraries(ptyloom-desktop PRIVATE
  "${_bridge_lib}"
  Qt6::Core Qt6::Gui Qt6::Widgets Qt6::Network
  Qt6::WebChannel Qt6::WebEngineCore Qt6::WebEngineWidgets)

# System libraries: see `cargo rustc -p ptyloom-bridge -- --print native-static-libs`.
if(WIN32)
  target_sources(ptyloom-desktop PRIVATE src-qt/ptyloom.rc)
  target_link_libraries(ptyloom-desktop PRIVATE
    ws2_32 userenv bcrypt ntdll advapi32 crypt32 shell32 ole32 secur32 rpcrt4
    propsys synchronization dbghelp cfgmgr32)
elseif(APPLE)
  target_link_libraries(ptyloom-desktop PRIVATE
    "-framework Security" "-framework CoreFoundation"
    "-framework SystemConfiguration" "-framework AppKit"
    "-framework CoreText" "-framework CoreGraphics")
else()
  qt_add_resources(ptyloom-desktop icons PREFIX "/" BASE icons FILES icons/icon.png)
  target_link_libraries(ptyloom-desktop PRIVATE pthread dl m)
endif()

if(MSVC)
  target_compile_options(ptyloom-desktop PRIVATE /W4 /utf-8 /permissive-)
else()
  target_compile_options(ptyloom-desktop PRIVATE -Wall -Wextra)
endif()

# Lets the executable run from the build directory. A separate target rather than
# POST_BUILD, so that a rebuilt frontend is picked up without relinking.
if(EXISTS "${_repo_root}/frontend/dist/index.html")
  add_custom_target(ptyloom-frontend-dist ALL
    COMMAND ${CMAKE_COMMAND} -E rm -rf "${CMAKE_BINARY_DIR}/resources/dist"
    COMMAND ${CMAKE_COMMAND} -E copy_directory
      "${_repo_root}/frontend/dist" "${CMAKE_BINARY_DIR}/resources/dist"
    COMMENT "Copying frontend/dist"
    VERBATIM)
  add_dependencies(ptyloom-frontend-dist ptyloom-desktop)
endif()
