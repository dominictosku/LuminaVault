mod desktop;
mod updates;
use tauri::{
    Emitter, Manager,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_dialog::DialogExt;

fn credential(server: &str) -> Result<keyring::Entry, String> {
    if server.is_empty() || server.len() > 2048 {
        return Err("Invalid server address".into());
    }
    keyring::Entry::new("com.luminavault.desktop", server).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_credential(server: String) -> Result<Option<String>, String> {
    match credential(&server)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
#[tauri::command]
fn write_credential(server: String, secret: String) -> Result<(), String> {
    credential(&server)?
        .set_password(&secret)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn delete_credential(server: String) -> Result<(), String> {
    match credential(&server)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
#[tauri::command]
fn set_unread_count(app: tauri::AppHandle, count: u32) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_tooltip(Some(format!("LuminaVault · {count} unread alerts")))
            .map_err(|e| e.to_string())?;
        tray.set_title(if count == 0 {
            None
        } else {
            Some(count.to_string())
        })
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[tauri::command]
async fn save_export(
    app: tauri::AppHandle,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let name = std::path::Path::new(&file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("export");
        let Some(selected) = app.dialog().file().set_file_name(name).blocking_save_file() else {
            return Ok(false);
        };
        let path = selected.into_path().map_err(|e| e.to_string())?;
        std::fs::write(path, bytes).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn show(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(desktop::Desktop::default())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            read_credential,
            write_credential,
            delete_credential,
            set_unread_count,
            save_export,
            desktop::desktop_initialize,
            desktop::desktop_connect,
            desktop::desktop_recover,
            desktop::desktop_status,
            desktop::desktop_preferences,
            desktop::desktop_register,
            updates::desktop_check_update,
            updates::desktop_install_update
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            let open = MenuItem::with_id(app, "open", "Open LuminaVault", true, None::<&str>)?;
            let alerts = MenuItem::with_id(app, "alerts", "Notifications", true, None::<&str>)?;
            let expense = MenuItem::with_id(app, "expense", "New expense", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &alerts, &expense, &quit])?;
            let mut tray = TrayIconBuilder::with_id("main")
                .menu(&menu)
                .tooltip("LuminaVault");
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            // Some Linux desktops have no tray host. A failure keeps normal close behavior.
            if let Err(error) = tray
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => desktop::request_quit(app),
                    "alerts" => {
                        show(app);
                        let _ = app.emit("navigate", "/notifications");
                    }
                    "expense" => {
                        show(app);
                        let _ = app.emit("navigate", "/transactions?action=new");
                    }
                    _ => show(app),
                })
                .build(app)
            {
                log::warn!("System tray is unavailable: {error}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.app_handle().tray_by_id("main").is_some() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if !app
                    .state::<desktop::Desktop>()
                    .quitting
                    .load(std::sync::atomic::Ordering::SeqCst)
                {
                    api.prevent_exit();
                    desktop::request_quit(app);
                }
            }
        });
}
