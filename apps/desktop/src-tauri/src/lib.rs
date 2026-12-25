mod clipboard;
mod commands;

use commands::AppState;
use ptyloom_core::SessionManager;
use ptyloom_protocol::AppSettings;
use ptyloom_storage::StorageRepository;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
#[cfg(target_os = "macos")]
use tauri::menu::PredefinedMenuItem;
use tauri::menu::{CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{Emitter, Manager};

fn to_tauri_accelerator(settings: &AppSettings, action: &str, fallback: &str) -> Option<String> {
    let raw = settings
        .shortcuts
        .get(action)
        .map(String::as_str)
        .unwrap_or(fallback)
        .trim();
    if raw.is_empty() {
        return None;
    }
    // Map "Ctrl+" to "CmdOrCtrl+" for cross-platform native menu display
    let mapped = raw
        .split('+')
        .map(|part| {
            let p = part.trim();
            if p.eq_ignore_ascii_case("ctrl") || p.eq_ignore_ascii_case("cmd") {
                "CmdOrCtrl".to_string()
            } else {
                p.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("+");
    Some(mapped)
}

pub fn build_app_menu<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    lang: &str,
    settings: &AppSettings,
) -> tauri::Result<Menu<R>> {
    let is_ko = lang == "ko";

    let mut view_left_b = MenuItemBuilder::with_id(
        "toggle_left_sidebar",
        if is_ko {
            "좌측 사이드바 토글"
        } else {
            "Toggle Left Sidebar"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_left_sidebar", "Ctrl+B") {
        view_left_b = view_left_b.accelerator(acc);
    }
    let view_left = view_left_b.build(app)?;

    let mut view_right_b = MenuItemBuilder::with_id(
        "toggle_right_sidebar",
        if is_ko {
            "우측 사이드바 토글"
        } else {
            "Toggle Right Sidebar"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_right_sidebar", "Ctrl+Alt+B") {
        view_right_b = view_right_b.accelerator(acc);
    }
    let view_right = view_right_b.build(app)?;

    let mut view_bottom_b = MenuItemBuilder::with_id(
        "toggle_bottom_panel",
        if is_ko {
            "하단 패널 토글"
        } else {
            "Toggle Bottom Panel"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_bottom_panel", "Ctrl+J") {
        view_bottom_b = view_bottom_b.accelerator(acc);
    }
    let view_bottom = view_bottom_b.build(app)?;

    let view_status_bar = CheckMenuItemBuilder::with_id(
        "toggle_status_bar",
        if is_ko { "상태 표시줄" } else { "Status Bar" },
    )
    .checked(settings.show_status_bar)
    .build(app)?;

    let view_quick_cmd_bar = CheckMenuItemBuilder::with_id(
        "toggle_quick_command_bar",
        if is_ko {
            "빠른 명령 바"
        } else {
            "Quick Command Bar"
        },
    )
    .checked(settings.show_quick_command_bar)
    .build(app)?;

    let mut view_fullscreen_b = MenuItemBuilder::with_id(
        "toggle_fullscreen",
        if is_ko { "전체 화면" } else { "Fullscreen" },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_fullscreen", "Alt+Enter") {
        view_fullscreen_b = view_fullscreen_b.accelerator(acc);
    }
    let view_fullscreen = view_fullscreen_b.build(app)?;

    let mut view_bookmarks_b = MenuItemBuilder::with_id(
        "toggle_view_bookmarks",
        if is_ko {
            "세션 북마크"
        } else {
            "Session Bookmarks"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_bookmarks", "Ctrl+Shift+B") {
        view_bookmarks_b = view_bookmarks_b.accelerator(acc);
    }
    let view_bookmarks = view_bookmarks_b.build(app)?;

    let mut view_open_sessions_b = MenuItemBuilder::with_id(
        "toggle_view_open_sessions",
        if is_ko {
            "열린 세션"
        } else {
            "Open Sessions"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_open_sessions", "Ctrl+Shift+L") {
        view_open_sessions_b = view_open_sessions_b.accelerator(acc);
    }
    let view_open_sessions = view_open_sessions_b.build(app)?;

    let mut view_quick_commands_b = MenuItemBuilder::with_id(
        "toggle_view_quick_commands",
        if is_ko {
            "빠른 명령"
        } else {
            "Quick Commands"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_quick_commands", "Ctrl+Shift+Q") {
        view_quick_commands_b = view_quick_commands_b.accelerator(acc);
    }
    let view_quick_commands = view_quick_commands_b.build(app)?;

    let mut view_broadcast_b = MenuItemBuilder::with_id(
        "toggle_view_broadcast",
        if is_ko {
            "Broadcast 입력"
        } else {
            "Broadcast Input"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "toggle_broadcast", "Ctrl+Shift+M") {
        view_broadcast_b = view_broadcast_b.accelerator(acc);
    }
    let view_broadcast = view_broadcast_b.build(app)?;

    let mut open_active_sftp_b = MenuItemBuilder::with_id(
        "open_active_sftp",
        if is_ko {
            "현재 세션 SFTP 열기"
        } else {
            "Open SFTP for Active Session"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "open_sftp", "Ctrl+Shift+S") {
        open_active_sftp_b = open_active_sftp_b.accelerator(acc);
    }
    let open_active_sftp_item = open_active_sftp_b.build(app)?;

    let mut font_size_increase_b = MenuItemBuilder::with_id(
        "font_size_increase",
        if is_ko {
            "글자 크기 확대"
        } else {
            "Increase Font Size"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "font_size_increase", "Ctrl+=") {
        font_size_increase_b = font_size_increase_b.accelerator(acc);
    }
    let font_size_increase_item = font_size_increase_b.build(app)?;

    let mut font_size_decrease_b = MenuItemBuilder::with_id(
        "font_size_decrease",
        if is_ko {
            "글자 크기 축소"
        } else {
            "Decrease Font Size"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "font_size_decrease", "Ctrl+-") {
        font_size_decrease_b = font_size_decrease_b.accelerator(acc);
    }
    let font_size_decrease_item = font_size_decrease_b.build(app)?;

    let mut font_size_reset_b = MenuItemBuilder::with_id(
        "font_size_reset",
        if is_ko {
            "글자 크기 초기화"
        } else {
            "Reset Font Size"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "font_size_reset", "Ctrl+0") {
        font_size_reset_b = font_size_reset_b.accelerator(acc);
    }
    let font_size_reset_item = font_size_reset_b.build(app)?;

    let mut save_bookmark_b = MenuItemBuilder::with_id(
        "save_bookmark",
        if is_ko {
            "현재 세션을 북마크에 저장"
        } else {
            "Save Current Session to Bookmarks"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "save_bookmark", "Ctrl+Shift+D") {
        save_bookmark_b = save_bookmark_b.accelerator(acc);
    }
    let save_bookmark_item = save_bookmark_b.build(app)?;

    let mut open_sessions_b = MenuItemBuilder::with_id(
        "open_session_manager",
        if is_ko {
            "세션 관리"
        } else {
            "Session Manager"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "open_session_manager", "Ctrl+O") {
        open_sessions_b = open_sessions_b.accelerator(acc);
    }
    let open_sessions_item = open_sessions_b.build(app)?;

    let mut quick_ssh_b = MenuItemBuilder::with_id(
        "open_quick_ssh",
        if is_ko {
            "간편 연결"
        } else {
            "Quick Connect"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "quick_connect", "Ctrl+Shift+E") {
        quick_ssh_b = quick_ssh_b.accelerator(acc);
    }
    let quick_ssh_item = quick_ssh_b.build(app)?;

    let mut close_session_b = MenuItemBuilder::with_id(
        "close_session",
        if is_ko {
            "세션 닫기"
        } else {
            "Close Session"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "close_session", "Ctrl+W") {
        close_session_b = close_session_b.accelerator(acc);
    }
    let close_session_item = close_session_b.build(app)?;

    let view_menu = SubmenuBuilder::new(app, if is_ko { "보기" } else { "View" })
        .item(&view_left)
        .item(&view_right)
        .item(&view_bottom)
        .separator()
        .item(&view_status_bar)
        .item(&view_quick_cmd_bar)
        .item(&view_fullscreen)
        .separator()
        .item(&view_bookmarks)
        .item(&view_open_sessions)
        .item(&view_quick_commands)
        .item(&view_broadcast)
        .item(&open_active_sftp_item)
        .separator()
        .item(&font_size_increase_item)
        .item(&font_size_decrease_item)
        .item(&font_size_reset_item)
        .separator()
        .item(&open_sessions_item)
        .item(&quick_ssh_item)
        .item(&save_bookmark_item)
        .separator()
        .item(&close_session_item)
        .build()?;

    let mut manual_b = MenuItemBuilder::with_id(
        "open_manual",
        if is_ko {
            "사용자 매뉴얼 (F1)"
        } else {
            "User Manual (F1)"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "manual", "F1") {
        manual_b = manual_b.accelerator(acc);
    }
    let manual_item = manual_b.build(app)?;

    let mut settings_b = MenuItemBuilder::with_id(
        "open_settings",
        if is_ko {
            "터미널 설정"
        } else {
            "Terminal Settings"
        },
    );
    if let Some(acc) = to_tauri_accelerator(settings, "open_settings", "Ctrl+,") {
        settings_b = settings_b.accelerator(acc);
    }
    let settings_item = settings_b.build(app)?;
    let about_item = MenuItemBuilder::with_id(
        "open_about",
        if is_ko {
            "소프트웨어 정보"
        } else {
            "About Ptyloom"
        },
    )
    .build(app)?;
    let help_menu = SubmenuBuilder::new(app, if is_ko { "도움말" } else { "Help" })
        .item(&manual_item)
        .item(&settings_item)
        .separator()
        .item(&about_item)
        .build()?;

    let builder = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    let builder = {
        let app_menu = SubmenuBuilder::new(app, "Ptyloom Terminal")
            .item(&PredefinedMenuItem::about(app, None, None)?)
            .separator()
            .item(&PredefinedMenuItem::hide(app, None)?)
            .item(&PredefinedMenuItem::hide_others(app, None)?)
            .item(&PredefinedMenuItem::show_all(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::quit(app, None)?)
            .build()?;
        let edit_menu = SubmenuBuilder::new(app, if is_ko { "편집" } else { "Edit" })
            .item(&PredefinedMenuItem::undo(app, None)?)
            .item(&PredefinedMenuItem::redo(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::cut(app, None)?)
            .item(&PredefinedMenuItem::copy(app, None)?)
            .item(&PredefinedMenuItem::paste(app, None)?)
            .item(&PredefinedMenuItem::select_all(app, None)?)
            .build()?;
        builder.item(&app_menu).item(&edit_menu)
    };
    builder.item(&view_menu).item(&help_menu).build()
}

#[cfg(not(test))]
pub fn build_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

pub fn run() {
    #[cfg(not(test))]
    run_with_context(build_context());
    #[cfg(test)]
    unreachable!("ptyloom_desktop_lib::run() is not invoked in unit tests");
}

#[allow(deprecated)]
#[cfg_attr(test, allow(dead_code))]
fn run_with_context(context: tauri::Context<tauri::Wry>) {
    let _ = rustls::crypto::ring::default_provider().install_default();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "ptyloom_desktop=info".into()),
        )
        .init();

    tauri::Builder::default()
        .setup(|app| {
            let db_path = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."))
                .join("ptyloom.db");
            let storage = Arc::new(
                StorageRepository::open(&db_path)
                    .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?,
            );
            let mp_status = storage
                .get_master_password_status()
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;
            let initial_settings = storage.get_settings().unwrap_or_default();
            let initial_lang = initial_settings.language.clone();
            let initially_unlocked = !(mp_status.enabled && mp_status.configured);
            let sessions = SessionManager::new();
            sessions.set_global_keepalive(initial_settings.keepalive_interval_secs);
            app.manage(AppState {
                sessions,
                storage,
                unlocked: AtomicBool::new(initially_unlocked),
                allow_close: AtomicBool::new(false),
                frontend_ready: AtomicBool::new(false),
                cached_fonts: tokio::sync::OnceCell::new(),
                sftp_windows: dashmap::DashMap::new(),
                dual_sftp_windows: dashmap::DashMap::new(),
            });

            let menu = build_app_menu(app.handle(), &initial_lang, &initial_settings)?;
            app.set_menu(menu)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if window.label() == "main" {
                        let state = window.state::<AppState>();
                        if state.frontend_ready.load(Ordering::Acquire)
                            && !state.allow_close.load(Ordering::Acquire)
                        {
                            api.prevent_close();
                            let _ = window.emit("app-close-requested", ());
                        }
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    let label = window.label().to_string();
                    if label.starts_with("sftp-dual-") {
                        let state = window.state::<AppState>();
                        if let Some((_, meta)) = state.dual_sftp_windows.remove(&label) {
                            if let Some(sid) = meta.session_id {
                                let sessions = Arc::clone(&state.sessions);
                                tauri::async_runtime::spawn(async move {
                                    let _ = sessions.close(sid).await;
                                });
                            }
                        }
                    }
                }
                _ => {}
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open_manual" => {
                let _ = app.emit("open-user-manual", ());
            }
            "open_settings" => {
                let _ = app.emit("open-settings", ());
            }
            "open_about" => {
                let _ = app.emit("open-about", ());
            }
            "open_session_manager" => {
                let _ = app.emit("open-session-manager", ());
            }
            "open_quick_ssh" => {
                let _ = app.emit("open-quick-ssh", ());
            }
            "save_bookmark" => {
                let _ = app.emit("save-bookmark-from-pane", ());
            }
            "toggle_left_sidebar" => {
                let _ = app.emit("toggle-left-sidebar", ());
            }
            "toggle_right_sidebar" => {
                let _ = app.emit("toggle-right-sidebar", ());
            }
            "toggle_bottom_panel" => {
                let _ = app.emit("toggle-bottom-panel", ());
            }
            "toggle_status_bar" => {
                let _ = app.emit("toggle-status-bar", ());
            }
            "toggle_quick_command_bar" => {
                let _ = app.emit("toggle-quick-command-bar", ());
            }
            "toggle_fullscreen" => {
                let _ = app.emit("toggle-fullscreen", ());
            }
            "toggle_view_bookmarks" => {
                let _ = app.emit("toggle-view-bookmarks", ());
            }
            "toggle_view_open_sessions" => {
                let _ = app.emit("toggle-view-open-sessions", ());
            }
            "toggle_view_quick_commands" => {
                let _ = app.emit("toggle-view-quick-commands", ());
            }
            "toggle_view_broadcast" => {
                let _ = app.emit("toggle-view-broadcast", ());
            }
            "open_active_sftp" => {
                let _ = app.emit("open-active-sftp", ());
            }
            "font_size_increase" => {
                let _ = app.emit("font-size-increase", ());
            }
            "font_size_decrease" => {
                let _ = app.emit("font-size-decrease", ());
            }
            "font_size_reset" => {
                let _ = app.emit("font-size-reset", ());
            }
            "close_session" => {
                let focused_aux = app
                    .webview_windows()
                    .into_iter()
                    .find(|(label, win)| {
                        (label.starts_with("sftp-") || label == "session-manager")
                            && win.is_focused().unwrap_or(false)
                    })
                    .map(|(_, win)| win);
                if let Some(aux_win) = focused_aux {
                    let _ = aux_win.close();
                } else if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.emit("close-active-session", ());
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::create_session,
            commands::write_session,
            commands::broadcast_sessions,
            commands::resize_session,
            commands::ack_session,
            commands::close_session,
            commands::set_session_encoding,
            commands::test_session_connection,
            commands::reset_saved_sessions,
            commands::list_bookmark_tree,
            commands::upsert_folder,
            commands::delete_folder,
            commands::upsert_bookmark,
            commands::delete_bookmark,
            commands::update_bookmark_encoding,
            commands::reorder_bookmark_tree,
            commands::paste_bookmark_items,
            commands::open_session_manager_window,
            commands::connect_bookmarks_from_window,
            commands::export_bookmarks,
            commands::import_bookmarks,
            commands::build_config_from_bookmark,
            commands::get_settings,
            commands::save_settings,
            commands::toggle_fullscreen,
            commands::is_fullscreen,
            commands::get_session_traffic,
            commands::write_session_delayed,
            commands::cancel_delayed_write,
            commands::modem_send_files,
            commands::modem_receive_files,
            commands::modem_cancel,
            commands::get_sftp_last_local_dir,
            commands::set_sftp_last_local_dir,
            commands::get_workspace_state,
            commands::save_workspace_state,
            commands::get_master_password_status,
            commands::verify_master_password,
            commands::set_master_key_mode,
            commands::set_master_password,
            commands::disable_master_password,
            commands::list_system_fonts,
            commands::confirm_app_exit,
            commands::clipboard_write_text,
            commands::clipboard_read_text,
            commands::sftp_list_dir,
            commands::sftp_download,
            commands::sftp_upload,
            commands::sftp_mkdir,
            commands::sftp_remove,
            commands::sftp_init,
            commands::sftp_rename,
            commands::sftp_chmod,
            commands::sftp_download_to_path,
            commands::open_sftp_window,
            commands::get_sftp_window_meta,
            commands::open_dual_sftp_window,
            commands::get_dual_sftp_window_meta,
            commands::set_dual_sftp_window_session,
            commands::pick_upload_files,
            commands::get_local_path_meta,
            commands::sftp_upload_from_path,
            commands::sftp_upload_chunk_begin,
            commands::sftp_upload_chunk_write,
            commands::sftp_upload_chunk_finish,
            commands::sftp_upload_chunk_abort,
            commands::create_sftp_session,
            commands::create_sftp_session_direct,
            commands::create_ftp_session,
            commands::create_ftp_session_direct,
            commands::test_ftp_connection,
            commands::local_fs_info,
            commands::local_fs_list_dir,
            commands::local_fs_mkdir,
            commands::local_fs_rename,
            commands::local_fs_remove,
            commands::save_file_with_dialog,
            commands::pick_save_path,
            commands::pick_folder_path,
            commands::pick_private_key_file,
            commands::get_app_version,
            commands::open_external_url,
            commands::is_store_managed_install,
            commands::check_for_updates,
            commands::install_app_update,
            commands::read_import_folder_files,
            commands::read_putty_registry_sessions,
        ])
        .run(context)
        .expect("error while running Ptyloom desktop application");
}
