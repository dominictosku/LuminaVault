//! The native host owns one backend and never exposes bootstrap/recovery keys to JavaScript.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

const HEADER: &str = "X-Lumina-Local-Secret";
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub mode: String,
    pub vault_id: String,
    pub remote_url: String,
    pub auto_check: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            mode: "choose".into(),
            vault_id: Uuid::new_v4().simple().to_string(),
            remote_url: String::new(),
            auto_check: false,
        }
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    name: String,
    created_at: u64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub mode: String,
    pub status: String,
    pub base_url: String,
    pub credential_id: String,
    pub transport_secret: String,
    pub error: Option<String>,
    pub data_directory: String,
    pub snapshots: Vec<Snapshot>,
    pub auto_check: bool,
    pub update_configured: bool,
    pub self_update_supported: bool,
}
pub struct Backend {
    child: Child,
    messages: mpsc::Receiver<Value>,
    url: String,
    transport: String,
    setup: String,
}
impl Drop for Backend {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
#[derive(Default)]
pub struct ManagerState {
    root: PathBuf,
    pub settings: Settings,
    backend: Option<Backend>,
    error: Option<String>,
    initialized: bool,
}
#[derive(Default)]
pub struct Desktop {
    pub inner: Arc<Mutex<ManagerState>>,
    pub busy: Arc<AtomicBool>,
    pub pending: Mutex<Option<tauri_plugin_updater::Update>>,
    pub quitting: AtomicBool,
}
pub struct BusyGuard(Arc<AtomicBool>);
impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}
impl Desktop {
    pub fn reserve(&self) -> Result<BusyGuard, String> {
        self.busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| "Another desktop operation is in progress.".to_string())?;
        Ok(BusyGuard(self.busy.clone()))
    }
}
fn private_directory(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    Ok(())
}
fn secret(vault: &str, kind: &str, existing: bool) -> Result<String, String> {
    let entry = keyring::Entry::new(
        "com.luminavault.desktop.backend",
        &format!("{vault}:{kind}"),
    )
    .map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(value) => Ok(value),
        Err(keyring::Error::NoEntry) if !existing => {
            let value = random_secret();
            entry.set_password(&value).map_err(|_| "Unlock your system keyring to create a local vault.".to_string())?;
            Ok(value)
        },
        _ => Err("The vault's system keyring keys are unavailable. Unlock the keyring, or restore a password-encrypted export into a new vault. Existing keys will not be replaced.".into()),
    }
}
fn random_secret() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}
pub fn validate_remote(raw: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(raw.trim())
        .map_err(|_| "Enter a complete HTTP or HTTPS server address.".to_string())?;
    if !["http", "https"].contains(&url.scheme())
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Server addresses must use HTTP(S), without credentials, a query or fragment.".into(),
        );
    }
    Ok(url.as_str().trim_end_matches('/').into())
}
pub fn self_update_supported() -> bool {
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
}
pub fn update_configured() -> bool {
    option_env!("LUMINA_UPDATE_URL").is_some_and(|v| v.starts_with("https://"))
        && option_env!("LUMINA_UPDATE_PUBLIC_KEY").is_some_and(|v| !v.trim().is_empty())
}
impl ManagerState {
    fn vault(&self) -> PathBuf {
        self.root.join("vaults").join(&self.settings.vault_id)
    }
    fn save(&self) -> Result<(), String> {
        let temp = self.root.join("settings.json.tmp");
        fs::write(
            &temp,
            serde_json::to_vec_pretty(&self.settings).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        fs::rename(temp, self.root.join("settings.json")).map_err(|e| e.to_string())
    }
    fn initialize(&mut self, app: &AppHandle, legacy: Option<String>) -> Result<(), String> {
        if self.initialized {
            return Ok(());
        }
        self.root = app.path().app_data_dir().map_err(|e| e.to_string())?;
        private_directory(&self.root)?;
        let path = self.root.join("settings.json");
        if path.exists() {
            self.settings = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
                .map_err(|_| {
                    "Desktop settings are damaged. Restore settings.json from a backup.".to_string()
                })?;
            Uuid::parse_str(&self.settings.vault_id)
                .map_err(|_| "Invalid vault identifier.".to_string())?;
            if self.settings.vault_id.len() != 32
                || !["choose", "local", "remote"].contains(&self.settings.mode.as_str())
            {
                return Err("Invalid desktop settings.".into());
            }
            if self.settings.mode == "remote" {
                self.settings.remote_url = validate_remote(&self.settings.remote_url)?;
            }
        } else {
            if let Some(url) = legacy.filter(|u| !u.trim().is_empty()) {
                self.settings.remote_url = validate_remote(&url)?;
                self.settings.mode = "remote".into();
            }
            self.save()?;
        }
        self.initialized = true;
        if self.settings.mode == "local" {
            self.start(app, false, None)?;
        }
        Ok(())
    }
    pub fn connection(&mut self) -> Connection {
        if let Some(backend) = self.backend.as_mut() {
            if !matches!(backend.child.try_wait(), Ok(None)) {
                self.backend = None;
                self.error = Some(
                    "The local vault stopped. Check the logs in the data folder, then retry."
                        .into(),
                );
            }
        }
        let vault = self.vault();
        let mut snapshots: Vec<Snapshot> = fs::read_dir(vault.join("recovery"))
            .into_iter()
            .flatten()
            .filter_map(|e| {
                let entry = e.ok()?;
                let name = entry.file_name().to_str()?.to_string();
                if !valid_snapshot(&name) {
                    return None;
                }
                let created_at = entry
                    .metadata()
                    .ok()?
                    .modified()
                    .ok()?
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()?
                    .as_secs();
                Some(Snapshot { name, created_at })
            })
            .collect();
        snapshots.sort_by_key(|s| std::cmp::Reverse(s.created_at));
        Connection {
            mode: self.settings.mode.clone(),
            status: if self.error.is_some() {
                "failed"
            } else if self.backend.is_some() || self.settings.mode == "remote" {
                "ready"
            } else {
                "stopped"
            }
            .into(),
            base_url: self
                .backend
                .as_ref()
                .map(|b| b.url.clone())
                .unwrap_or_else(|| {
                    if self.settings.mode == "remote" {
                        self.settings.remote_url.clone()
                    } else {
                        String::new()
                    }
                }),
            credential_id: if self.settings.mode == "local" {
                format!("local-vault:{}", self.settings.vault_id)
            } else {
                self.settings.remote_url.clone()
            },
            transport_secret: self
                .backend
                .as_ref()
                .map(|b| b.transport.clone())
                .unwrap_or_default(),
            error: self.error.clone(),
            data_directory: vault.display().to_string(),
            snapshots,
            auto_check: self.settings.auto_check,
            update_configured: update_configured(),
            self_update_supported: self_update_supported(),
        }
    }
    fn start(
        &mut self,
        app: &AppHandle,
        retry: bool,
        snapshot: Option<String>,
    ) -> Result<(), String> {
        self.error = None;
        self.stop(false)?;
        let result = self.spawn(app, retry, snapshot);
        match result {
            Ok(backend) => {
                self.backend = Some(backend);
                Ok(())
            }
            Err(error) => {
                self.error = Some(error.clone());
                Err(error)
            }
        }
    }
    fn spawn(
        &self,
        app: &AppHandle,
        retry: bool,
        snapshot: Option<String>,
    ) -> Result<Backend, String> {
        let vault = self.vault();
        private_directory(&vault)?;
        let existing = vault.join("luminavault.db").exists();
        let jwt = secret(&self.settings.vault_id, "jwt", existing)?;
        let recovery = secret(&self.settings.vault_id, "recovery", existing)?;
        let transport = random_secret();
        let setup = random_secret();
        let packaged = std::env::current_exe()
            .map_err(|e| e.to_string())?
            .parent()
            .ok_or("Cannot locate the desktop application.")?
            .join(format!(
                "luminavault-backend{}",
                std::env::consts::EXE_SUFFIX
            ));
        let development = cfg!(debug_assertions) && !packaged.exists();
        let executable = if development {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("binaries")
                .join(format!(
                    "luminavault-backend-{}{}",
                    env!("LUMINA_TARGET"),
                    std::env::consts::EXE_SUFFIX
                ))
        } else {
            packaged
        };
        let resources = if development {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/backend")
        } else {
            app.path()
                .resource_dir()
                .map_err(|e| e.to_string())?
                .join("resources/backend")
        };
        let extraction = app
            .path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
            .join("dotnet");
        private_directory(&extraction)?;
        let mut command = Command::new(executable);
        command
            .arg("--desktop-managed")
            .arg("--contentRoot")
            .arg(resources)
            .env("ASPNETCORE_ENVIRONMENT", "Production")
            .env("DOTNET_ENVIRONMENT", "Production")
            .env("LUMINA_DATA_DIR", &vault)
            .env("DOTNET_BUNDLE_EXTRACT_BASE_DIR", extraction)
            .env_remove("LUMINA_JWT_KEY")
            .env_remove("LUMINA_SETUP_SECRET")
            .env_remove("ASPNETCORE_URLS")
            .env_remove("LUMINA_RECOVER_SNAPSHOT")
            .env_remove("LUMINA_RETRY_UPGRADE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if retry {
            command.env("LUMINA_RETRY_UPGRADE", "1");
        }
        if let Some(name) = snapshot {
            if !valid_snapshot(&name) {
                return Err("Invalid recovery snapshot.".into());
            }
            command.env("LUMINA_RECOVER_SNAPSHOT", name);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let child = command
            .spawn()
            .map_err(|e| format!("Cannot launch the bundled backend: {e}"))?;
        let (tx, messages) = mpsc::channel();
        let mut backend = Backend {
            child,
            messages,
            url: String::new(),
            transport,
            setup,
        };
        let stdout = backend
            .child
            .stdout
            .take()
            .ok_or("Backend output pipe is unavailable.")?;
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(json) = line.strip_prefix("LUMINA_DESKTOP ") {
                    if let Ok(value) = serde_json::from_str(json) {
                        if tx.send(value).is_err() {
                            break;
                        }
                    }
                }
            }
        });
        let bootstrap = json!({"vaultId":self.settings.vault_id,"jwtKey":jwt,"recoveryKey":recovery,"transportSecret":backend.transport,"setupSecret":backend.setup});
        writeln!(
            backend
                .child
                .stdin
                .as_mut()
                .ok_or("Backend input pipe is unavailable.")?,
            "{bootstrap}"
        )
        .map_err(|e| e.to_string())?;
        let message = backend
            .messages
            .recv_timeout(Duration::from_secs(120))
            .map_err(|_| {
                "The local vault did not become ready. Check its logs and system keyring."
                    .to_string()
            })?;
        if message["state"] != "ready" {
            return Err(message["error"]
                .as_str()
                .unwrap_or("Local vault startup failed.")
                .into());
        }
        let url = message["url"]
            .as_str()
            .ok_or("Backend did not report its address.")?;
        let address = reqwest::Url::parse(url).map_err(|e| e.to_string())?;
        if address.scheme() != "http"
            || address.host_str() != Some("127.0.0.1")
            || address.port().is_none()
            || message["apiVersion"] != 1
            || message["vaultId"] != self.settings.vault_id
            || message["version"] != app.package_info().version.to_string()
        {
            return Err("The bundled backend is incompatible with this desktop release.".into());
        }
        let response = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(10))
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?
            .get(format!("{url}/internal/health"))
            .header(HEADER, &backend.transport)
            .send()
            .map_err(|_| "The local vault health check failed.".to_string())?;
        if !response.status().is_success() {
            return Err("The local vault health check failed.".into());
        }
        backend.url = url.into();
        Ok(backend)
    }
    pub fn stop(&mut self, snapshot: bool) -> Result<(), String> {
        let Some(mut backend) = self.backend.take() else {
            return Ok(());
        };
        if backend
            .child
            .try_wait()
            .map_err(|e| e.to_string())?
            .is_some()
        {
            return if snapshot {
                Err("The backend stopped before it could create a recovery snapshot.".into())
            } else {
                Ok(())
            };
        }
        writeln!(
            backend
                .child
                .stdin
                .as_mut()
                .ok_or("Backend control pipe closed.")?,
            "{}",
            if snapshot { "snapshot-stop" } else { "stop" }
        )
        .map_err(|e| e.to_string())?;
        let deadline = Instant::now() + Duration::from_secs(90);
        loop {
            if let Some(status) = backend.child.try_wait().map_err(|e| e.to_string())? {
                // The pipe reader may be scheduled after the child exits. Wait for its final
                // acknowledgement instead of racing a nonblocking queue inspection.
                let verified = !snapshot
                    || backend
                        .messages
                        .recv_timeout(Duration::from_secs(5))
                        .is_ok_and(|m| m["state"] == "stopped" && m["snapshot"].is_string());
                if !status.success() || (snapshot && !verified) {
                    return Err(
                        "The backend could not finish safely. The update has been cancelled."
                            .into(),
                    );
                }
                return Ok(());
            }
            if Instant::now() > deadline {
                return Err(
                    "The backend did not stop in time. The update has been cancelled.".into(),
                );
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
}
fn valid_snapshot(name: &str) -> bool {
    name.strip_prefix("upgrade-")
        .and_then(|n| n.strip_suffix(".lvbackup"))
        .is_some_and(|id| id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()))
}
#[tauri::command]
pub async fn desktop_initialize(
    app: AppHandle,
    state: tauri::State<'_, Desktop>,
    legacy_server: Option<String>,
) -> Result<Connection, String> {
    let _guard = state.reserve()?;
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut m = inner.lock().map_err(|e| e.to_string())?;
        if let Err(error) = m.initialize(&app, legacy_server) {
            m.error = Some(error);
        }
        Ok(m.connection())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn desktop_connect(
    app: AppHandle,
    state: tauri::State<'_, Desktop>,
    mode: String,
    remote_url: String,
) -> Result<Connection, String> {
    let _guard = state.reserve()?;
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut m = inner.lock().map_err(|e| e.to_string())?;
        if !m.initialized {
            return Err(
                "Desktop settings could not be loaded. Restart after repairing settings.json."
                    .into(),
            );
        }
        if !["local", "remote"].contains(&mode.as_str()) {
            return Err("Select a local vault or a remote server.".into());
        }
        let remote = if mode == "remote" {
            validate_remote(&remote_url)?
        } else {
            m.settings.remote_url.clone()
        };
        m.stop(false)?;
        m.settings.mode = mode;
        m.settings.remote_url = remote;
        m.error = None;
        m.save()?;
        if m.settings.mode == "local" {
            let _ = m.start(&app, false, None);
        }
        Ok(m.connection())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn desktop_recover(
    app: AppHandle,
    state: tauri::State<'_, Desktop>,
    snapshot: Option<String>,
    confirmation: Option<String>,
) -> Result<Connection, String> {
    if snapshot.is_some() && confirmation.as_deref() != Some("RESTORE") {
        return Err("Confirm the replacement of the current vault before restoring.".into());
    }
    let _guard = state.reserve()?;
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut m = inner.lock().map_err(|e| e.to_string())?;
        if !m.initialized || m.settings.mode != "local" {
            return Err("No local vault is selected.".into());
        }
        let _ = m.start(&app, true, snapshot);
        Ok(m.connection())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn desktop_status(state: tauri::State<'_, Desktop>) -> Result<Connection, String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Ok(inner.lock().map_err(|e| e.to_string())?.connection())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn desktop_preferences(
    state: tauri::State<'_, Desktop>,
    auto_check: bool,
) -> Result<(), String> {
    let mut m = state.inner.lock().map_err(|e| e.to_string())?;
    if !m.initialized {
        return Err("Desktop settings could not be loaded.".into());
    }
    m.settings.auto_check = auto_check;
    m.save()
}
#[tauri::command]
pub async fn desktop_register(
    state: tauri::State<'_, Desktop>,
    username: String,
    password: String,
) -> Result<Value, String> {
    let (url, transport, setup) = {
        let m = state.inner.lock().map_err(|e| e.to_string())?;
        let b = m
            .backend
            .as_ref()
            .ok_or("The local vault is not running.")?;
        (b.url.clone(), b.transport.clone(), b.setup.clone())
    };
    let response = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?
        .post(format!("{url}/api/auth/register"))
        .header(HEADER, transport)
        .header("X-Lumina-Client", "desktop")
        .json(&json!({"username":username,"password":password,"setupSecret":setup}))
        .send()
        .await
        .map_err(|_| "The local vault could not be reached.".to_string())?;
    let status = response.status();
    let body: Value = response
        .json()
        .await
        .map_err(|_| "Unexpected registration response.".to_string())?;
    if !status.is_success() {
        return Err(body["detail"]
            .as_str()
            .unwrap_or("Registration failed. Check the username and password requirements.")
            .into());
    }
    Ok(body)
}
pub fn request_quit(app: &AppHandle) {
    let state = app.state::<Desktop>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    let inner = state.inner.clone();
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(mut m) = inner.lock() {
            let _ = m.stop(false);
        }
        app.exit(0);
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn shutdown_waits_for_the_snapshot_acknowledgement_after_child_exit() {
        let child = Command::new("sh")
            .args(["-c", "read command; exit 0"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let (sender, messages) = mpsc::channel();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            sender
                .send(json!({"state":"stopped","snapshot":"verified.lvbackup"}))
                .unwrap();
        });
        let mut manager = ManagerState {
            backend: Some(Backend {
                child,
                messages,
                url: String::new(),
                transport: String::new(),
                setup: String::new(),
            }),
            ..Default::default()
        };
        assert!(manager.stop(true).is_ok());
        assert!(manager.backend.is_none());
    }
    #[test]
    fn remote_addresses_reject_credentials_and_non_http() {
        for url in [
            "file:///tmp/db",
            "https://user:password@example.org",
            "https://vault.test?token=secret",
            "https://vault.test/#x",
        ] {
            assert!(validate_remote(url).is_err());
        }
        assert_eq!(
            validate_remote("https://vault.test/base/").unwrap(),
            "https://vault.test/base"
        );
    }
    #[test]
    fn recovery_names_cannot_escape_the_vault() {
        assert!(valid_snapshot(
            "upgrade-0123456789abcdef0123456789abcdef.lvbackup"
        ));
        for name in [
            "../backup.lvbackup",
            "upgrade-../secrets.lvbackup",
            "upgrade-abc.lvbackup",
        ] {
            assert!(!valid_snapshot(name));
        }
    }
}
