use crate::desktop::{Desktop, self_update_supported, update_configured};
use serde_json::{Value, json};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

#[tauri::command]
pub async fn desktop_check_update(
    app: AppHandle,
    state: tauri::State<'_, Desktop>,
) -> Result<Value, String> {
    let _guard = state.reserve()?;
    *state.pending.lock().map_err(|e| e.to_string())? = None;
    if !update_configured() {
        return Err("This build has no update publisher configured.".into());
    }
    if !self_update_supported() {
        return Err("Install updates using your package manager, or use the AppImage edition for in-app updates.".into());
    }
    let url = option_env!("LUMINA_UPDATE_URL")
        .unwrap_or_default()
        .parse()
        .map_err(|_| "Invalid update endpoint.".to_string())?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .pubkey(option_env!("LUMINA_UPDATE_PUBLIC_KEY").unwrap_or_default())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|_| {
        "Cannot check for updates. Check your connection and try again.".to_string()
    })?;
    if let Some(update) = update {
        if update.download_url.scheme() != "https" {
            return Err("The update download must use HTTPS.".into());
        }
        // Releases declare the client API they use. A remote server is checked again before installation.
        if update.raw_json["api_version"].as_u64().is_none() {
            return Err("The update is missing its API compatibility information.".into());
        }
        let result = json!({"available":true,"version":update.version,"notes":update.body});
        *state.pending.lock().map_err(|e| e.to_string())? = Some(update);
        Ok(result)
    } else {
        Ok(json!({"available":false}))
    }
}

#[tauri::command]
pub async fn desktop_install_update(
    app: AppHandle,
    state: tauri::State<'_, Desktop>,
) -> Result<(), String> {
    let _guard = state.reserve()?;
    let update = state
        .pending
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("Check for an update first.")?;
    let (mode, remote) = {
        let m = state.inner.lock().map_err(|e| e.to_string())?;
        (m.settings.mode.clone(), m.settings.remote_url.clone())
    };
    if mode == "remote" {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        let compatibility: Value = client.get(format!("{remote}/api/system/compatibility")).send().await
            .map_err(|_| "The remote server must be reachable before updating.".to_string())?
            .error_for_status().map_err(|_| "Update the remote server to a release with compatibility checks before updating this client.".to_string())?
            .json().await.map_err(|_| "The remote server returned invalid compatibility information.".to_string())?;
        let api = update.raw_json["api_version"]
            .as_u64()
            .ok_or("Missing API version.")?;
        let min = compatibility["minimumClientApi"]
            .as_u64()
            .ok_or("Missing compatibility range.")?;
        let max = compatibility["maximumClientApi"]
            .as_u64()
            .ok_or("Missing compatibility range.")?;
        if !(min..=max).contains(&api) {
            return Err("This desktop update requires a different remote server version. Update the server first.".into());
        }
    }
    let _ = app.emit(
        "desktop-update-progress",
        json!({"phase":"downloading","downloaded":0}),
    );
    let mut downloaded = 0usize;
    let bytes = update.download(|chunk, total| {
        downloaded += chunk;
        let _ = app.emit("desktop-update-progress", json!({"phase":"downloading","downloaded":downloaded,"total":total}));
    }, || {}).await.map_err(|_| "The update could not be downloaded or its signature was invalid. The installed app is unchanged.".to_string())?;
    // download() verifies the signed package and version before any shutdown or installation.
    let _ = app.emit("desktop-update-progress", json!({"phase":"preparing"}));
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut m = inner.lock().map_err(|e| e.to_string())?;
        if m.settings.mode == "local" {
            if m.connection().status != "ready" {
                return Err("Start or recover the local vault before installing an update.".into());
            }
            m.stop(true)?;
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("desktop-update-progress", json!({"phase":"installing"}));
    if let Err(error) = update.install(bytes) {
        let _ = app.emit("desktop-update-progress", json!({"phase":"failed"}));
        return Err(format!(
            "Installation failed: {error}. Restart LuminaVault to reopen the local vault. Its recovery snapshot is retained."
        ));
    }
    // On Windows the installer exits the process; other platforms return here.
    app.state::<Desktop>()
        .quitting
        .store(true, std::sync::atomic::Ordering::SeqCst);
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri_plugin_updater::UpdaterExt;

    // Disposable test key. Only its public key and signed payload are committed.
    fn candidate(version: &str) -> tauri_plugin_updater::Update {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::from_str::<Value>(include_str!("../tauri.conf.json")).unwrap()["plugins"]["updater"].clone(),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app
            .updater_builder()
            .pubkey(include_str!("../tests/fixtures/updater-test.pub").trim())
            .target("test-platform")
            .executable_path("test.app/Contents/MacOS/app")
            .endpoints(vec!["https://example.invalid/latest.json".parse().unwrap()])
            .unwrap()
            .build()
            .unwrap();
        updater
            .restore_update(json!({
                "version":version,
                "platforms":{"test-platform":{
                    "url":"https://example.invalid/package",
                    "signature":include_str!("../tests/fixtures/updater-payload.sig").trim()
                }}
            }))
            .unwrap()
            .unwrap()
    }
    #[test]
    fn updater_verifies_artifact_and_rejects_tampering() {
        let update = candidate("99.0.0");
        assert!(
            update
                .verify(include_bytes!("../tests/fixtures/updater-payload"))
                .is_ok()
        );
        assert!(update.verify(b"tampered payload").is_err());
    }
    #[test]
    fn updater_rejects_manifest_version_spoofing() {
        assert!(
            candidate("100.0.0")
                .verify(include_bytes!("../tests/fixtures/updater-payload"))
                .is_err()
        );
    }
}
