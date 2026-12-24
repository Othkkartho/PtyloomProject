mod clipboard;
mod commands;

use commands::AppState;
use ptyloom_core::SessionManager;
use ptyloom_storage::StorageRepository;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
#[cfg(target_os = "macos")]
use tauri::menu::PredefinedMenuItem;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{Emitter, Manager};

pub fn build_app_menu<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    lang: &str,
) -> tauri::Result<Menu<R>> {
    let is_ko = lang == "ko";

    let view_left = MenuItemBuilder::with_id(
        "toggle_left_sidebar",
        if is_ko {
            "좌측 사이드바 토글"
        } else {
            "Toggle Left Sidebar"
        },
    )
    .accelerator("CmdOrCtrl+B")
    .build(app)?;
    let view_right = MenuItemBuilder::with_id(
        "toggle_right_sidebar",
        if is_ko {
            "우측 사이드바 토글"
        } else {
            "Toggle Right Sidebar"
        },
    )
    .accelerator("CmdOrCtrl+Alt+B")
    .build(app)?;
    let view_bottom = MenuItemBuilder::with_id(
        "toggle_bottom_panel",
        if is_ko {
            "하단 패널 토글"
        } else {
            "Toggle Bottom Panel"
        },
    )
    .accelerator("CmdOrCtrl+J")
    .build(app)?;
    let view_bookmarks = MenuItemBuilder::with_id(
        "toggle_view_bookmarks",
        if is_ko {
            "세션 북마크"
        } else {
            "Session Bookmarks"
        },
    )
    .accelerator("CmdOrCtrl+Shift+B")
    .build(app)?;
    let view_broadcast = MenuItemBuilder::with_id(
        "toggle_view_broadcast",
        if is_ko {
            "Broadcast 입력"
        } else {
            "Broadcast Input"
        },
    )
    .accelerator("CmdOrCtrl+Shift+M")
    .build(app)?;
    let open_active_sftp_item = MenuItemBuilder::with_id(
        "open_active_sftp",
        if is_ko {
            "현재 세션 SFTP 열기"
        } else {
            "Open SFTP for Active Session"
        },
    )
    .accelerator("CmdOrCtrl+Shift+S")
    .build(app)?;
    let font_size_increase_item = MenuItemBuilder::with_id(
        "font_size_increase",
        if is_ko {
            "글자 크기 확대"
        } else {
            "Increase Font Size"
        },
    )
    .accelerator("CmdOrCtrl+=")
    .build(app)?;
    let font_size_decrease_item = MenuItemBuilder::with_id(
        "font_size_decrease",
        if is_ko {
            "글자 크기 축소"
        } else {
            "Decrease Font Size"
        },
    )
    .accelerator("CmdOrCtrl+-")
    .build(app)?;
    let font_size_reset_item = MenuItemBuilder::with_id(
        "font_size_reset",
        if is_ko {
            "글자 크기 초기화"
        } else {
            "Reset Font Size"
        },
    )
    .accelerator("CmdOrCtrl+0")
    .build(app)?;
    let save_bookmark_item = MenuItemBuilder::with_id(
        "save_bookmark",
        if is_ko {
            "현재 세션을 북마크에 저장"
        } else {
            "Save Current Session to Bookmarks"
        },
    )
    .accelerator("CmdOrCtrl+Shift+D")
    .build(app)?;
    let open_sessions_item = MenuItemBuilder::with_id(
        "open_session_manager",
        if is_ko {
            "세션 관리"
        } else {
            "Session Manager"
        },
    )
    .accelerator("CmdOrCtrl+O")
    .build(app)?;
    let quick_ssh_item = MenuItemBuilder::with_id(
        "open_quick_ssh",
        if is_ko {
            "간편 연결"
        } else {
            "Quick Connect"
        },
    )
    .accelerator("CmdOrCtrl+Shift+E")
    .build(app)?;
    let close_session_item = MenuItemBuilder::with_id(
        "close_session",
        if is_ko {
            "세션 닫기"
        } else {
            "Close Session"
        },
    )
    .accelerator("CmdOrCtrl+W")
    .build(app)?;
    let view_menu = SubmenuBuilder::new(app, if is_ko { "보기" } else { "View" })
        .item(&view_left)
        .item(&view_right)
        .item(&view_bottom)
        .separator()
        .item(&view_bookmarks)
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

    let manual_item = MenuItemBuilder::with_id(
        "open_manual",
        if is_ko {
            "사용자 매뉴얼 (F1)"
        } else {
            "User Manual (F1)"
        },
    )
    .accelerator("F1")
    .build(app)?;
    let settings_item = MenuItemBuilder::with_id(
        "open_settings",
        if is_ko {
            "터미널 설정"
        } else {
            "Terminal Settings"
        },
    )
    .accelerator("CmdOrCtrl+,")
    .build(app)?;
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

            let menu = build_app_menu(app.handle(), &initial_lang)?;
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
            "toggle_view_bookmarks" => {
                let _ = app.emit("toggle-view-bookmarks", ());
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
