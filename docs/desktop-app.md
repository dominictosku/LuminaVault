# LuminaVault desktop

The desktop app includes the Angular UI, Tauri host and a self-contained .NET backend. End users do not need to install .NET. Choose **Open local vault** on first launch, or enter the address of an existing server. Previously saved remote addresses are preserved on upgrade.

Local and remote vaults have separate accounts and data. Switching modes does not synchronize or merge them. Use the existing export/import tools to move data deliberately. Connection and update controls are available from **Change** on the login screen and **Settings → Server connection**.

## Local storage and process lifecycle

The platform's application-data directory for `com.luminavault.desktop` contains:

```text
settings.json
vaults/<vault-id>/
  luminavault.db
  uploads/
  keys/
  logs/
  recovery/upgrade-<id>.lvbackup
```

The UI displays the actual data directory. These files live outside the installation directory and survive app updates. Linux uses the XDG data directory, macOS Application Support, and Windows the current user's application data. Runtime extraction uses a private application-cache directory.

The native host starts one owned backend on `127.0.0.1` with an OS-assigned port. It waits for a structured readiness message and a database health check before restoring the user session. A per-vault file lock prevents a second backend from opening the same vault; the desktop single-instance plugin brings an existing window forward.

JWT and recovery-encryption keys live in the OS keyring. Launch transport and setup secrets are random and pass through inherited stdin, never command-line arguments or URLs. The renderer receives only the temporary transport secret; registration is mediated by Rust. All ordinary requests still require the user's authentication where applicable. Refresh credentials use a stable `local-vault:<id>` keyring identity even when the port changes.

Linux needs an unlocked Secret Service keyring. macOS and Windows use their native credential stores. Missing keys for an existing vault cause a recovery error; the app never silently replaces them. Keep a password-encrypted export for recovery on another machine: automatic recovery snapshots depend on this machine's keyring.

Closing the window hides it when a tray is available; the backend continues running. **Quit** drains backend requests and stops background jobs before exit, with a bounded forced-stop fallback. Closing the inherited pipe also stops the backend after an unexpected parent exit. A crashed backend shows recovery controls instead of silently restarting during a write.

## Updates and recovery

The app can check manually or, when enabled, on startup. It never installs automatically. **Install and restart** requires a deliberate confirmation, refuses an active frontend save/import/upload and blocks new frontend writes while updating.

1. Check the release feed. In remote mode, confirm that the selected server supports the new client's declared API version.
2. Download the package and verify its Tauri signature, including the signed release version.
3. In local mode, stop accepting requests, drain writes and background work, then create and verify an encrypted snapshot of SQLite, uploads and encryption keys.
4. Stop the owned backend, install the complete desktop release and restart.
5. Before opening an existing vault with a different release/schema, create a migration snapshot and write an upgrade journal. Clear the journal only after migrations succeed.

Interrupted migrations require explicit retry or recovery. Unknown applied migrations and vaults last opened by a newer application are rejected. **Recovery snapshots → Restore** requires typing `RESTORE`, replaces the vault, and revokes prior sessions. Recovery does not silently discard changes or automatically install older executables. To roll back an app release, install a compatible older binary and explicitly restore its matching snapshot. The restore process also retains the replaced files under the vault's recovery-work directories.

Windows installers, macOS application bundles and Linux AppImages support in-app updates. Debian/RPM installations use their package manager or a newer installer. Their next launch still performs the same migration snapshot/journal checks.

A developer build without an update endpoint or public key remains usable and clearly reports that updates are not configured. No sample signing key or live publisher URL is embedded.

## Building

Install Node 22, .NET SDK 10, Rust (minimum 1.94; CI uses 1.100.0) and [Tauri's native prerequisites](https://v2.tauri.app/start/prerequisites/). Linux additionally needs Secret Service, OpenSSL/DBus development libraries, ICU and the appropriate WebKitGTK libraries. Windows uses WebView2 and MSVC; macOS needs Xcode command-line tools.

```bash
cd LuminaVault-Frontend
npm ci
npm run tauri:dev
# or
npm run tauri:build
npm run tauri:appimage
npm run tauri:deb
```

The pre-build hook calls `scripts/desktop/prepare.mjs`: native-RID `dotnet publish`, self-contained single-file output, native-library extraction enabled, trimming disabled, matching application version, and runtime/package license notices. Generated sidecars and resources are ignored by Git. Plain `cargo check`/`cargo test` requires running `npm run desktop:prepare` first.

Supported release targets:

| Platform | Rust target | .NET RID |
| --- | --- | --- |
| Linux x64 | `x86_64-unknown-linux-gnu` | `linux-x64` |
| Windows x64 | `x86_64-pc-windows-msvc` | `win-x64` |
| macOS Apple silicon | `aarch64-apple-darwin` | `osx-arm64` |
| macOS Intel | `x86_64-apple-darwin` | `osx-x64` |

Build each target on its native architecture. Installers are written below `LuminaVault-Frontend/src-tauri/target/release/bundle/`. A self-contained backend increases installer size; it still requires native OS libraries such as ICU on Linux.

## Release configuration

GitHub uses `.github/workflows/publish.yml`, matching LuminaPath's `Release` workflow structure: `prepare → verify → dockerhub/desktop → release`. Push a stable `vX.Y.Z` tag or run **Actions → Release → Run workflow** with `release_tag` set to an existing tag. Every job checks out the exact commit resolved by `prepare`. Keep `tauri.conf.json`, `Cargo.toml`, the backend project version and frontend `package.json`/lockfile aligned before tagging.

Set the GitHub secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (a Docker Hub token with push access). The workflow publishes:

- `docker.io/<username>/luminavault-backend`
- `docker.io/<username>/luminavault-web`

Images receive `X.Y.Z`, `X.Y` and `sha-<full-commit>` tags. A version-tag push also publishes `latest`; a manual release run does not move the Docker `latest` tag. Builds currently target Linux x64, matching LuminaPath's native Docker build. OCI labels record the exact source revision and MIT license.

The same workflow builds Linux **AppImage**, Debian/RPM packages and a Windows **NSIS .exe installer** on native hosted runners. GitHub release attachments include those installers, source and license archives, and `SHA256SUMS`. With neither updater key configured, these are release-mode manual-install builds; Windows code signing is optional, and an unsigned installer may display Windows trust warnings. Supplying only one updater key is an error. With both updater keys configured, the workflow also signs the update packages and publishes `latest.json`. The update URL defaults to `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`, overridable with `LUMINA_UPDATE_URL`.

Set repository variable `LUMINA_RELEASE_MACOS=true` to add both macOS architectures; those jobs require the Apple signing/notarization secrets listed below. Without that setting, missing Apple credentials do not prevent AppImage/EXE releases. Keep the signing keys and selected platform set consistent across releases once in-app updates are enabled. Release downloads must be public for unattended update checks.

The final GitHub release is kept as a draft until all files have uploaded, then published using the built-in `GITHUB_TOKEN`. No separate GitHub release PAT is needed. Existing releases are refused; inspect and explicitly delete an incomplete draft before retrying. Docker publishing completes independently of desktop builds; if a native build fails, its images may already exist, but the GitHub release/feed will not be published.

Gitea keeps its separate `.gitea/workflows/desktop-release.yml` for the complete four-platform signed release. Dispatch it with **publish=false** to inspect artifacts, then **publish=true** to publish. It needs trusted native runners labeled `desktop-linux-x64`, `desktop-windows-x64`, `desktop-macos-arm64` and `desktop-macos-x64`, with Node, Python, .NET and rustup available. Its workflow uses the Gitea-compatible v3 artifact protocol. The existing Gitea registry image publishing is unchanged.

Restrict who can dispatch signing jobs and modify release tags; do not run untrusted PR code on signing runners.

Configure these repository/environment variables:

| Variable | Value |
| --- | --- |
| `LUMINA_UPDATE_URL` | Stable public HTTPS URL serving a Tauri `latest.json` feed |
| `LUMINA_UPDATE_PUBLIC_KEY` | Contents of the public key generated by the Tauri signer |
| `LUMINA_RELEASE_PROVIDER` | Gitea/manual publisher only: `gitea` or `github` |
| `LUMINA_RELEASE_API` (Gitea/manual publisher) | `https://your-gitea/api/v1` or `https://api.github.com` |
| `LUMINA_RELEASE_REPOSITORY` (Gitea/manual publisher) | `owner/repository` |
| `LUMINA_RELEASE_DOWNLOAD_BASE` (Gitea/manual publisher) | `https://host/owner/repository/releases/download` (workflow appends the release tag) |

Configure these secrets:

- `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` for updater signatures.
- Gitea/manual publishing only: `LUMINA_RELEASE_TOKEN`, scoped to publishing releases in the destination repository.
- Windows: `WINDOWS_CERTIFICATE` (base64 PFX) and `WINDOWS_CERTIFICATE_PASSWORD`. The workflow imports it temporarily and passes its thumbprint to the bundler. Locally, import the certificate first and set `LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT`.
- macOS: `APPLE_CERTIFICATE` (base64 P12), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (app-specific password) and `APPLE_TEAM_ID`. The workflow signs, notarizes and validates the application, then smoke-tests the signed embedded backend. Entitlements permit the bundled .NET runtime's JIT and extracted native libraries.

Generate signing keys with the installed Tauri CLI's `signer generate` command and keep the private key outside the repository. The publisher needs the original private key for later releases. Updater signatures and Windows/macOS platform signatures are separate requirements. See the official [updater](https://v2.tauri.app/plugin/updater/), [Windows signing](https://v2.tauri.app/distribute/sign/windows/) and [macOS signing](https://v2.tauri.app/distribute/sign/macos/) documentation.

For local release builds with these environment variables configured:

```bash
LUMINA_RELEASE_TAG=v0.1.0 node scripts/desktop/release.mjs
```

For a local unsigned manual-install build, additionally set `LUMINA_ALLOW_UNSIGNED=true` and leave both updater keys unset.

The feed assembler requires every target selected in the release plan (all four by default for Gitea), unique immutable URLs, and version-bound signatures. Unsigned collections deliberately omit the feed. `api_version` identifies the HTTP API used by that client release; update it deliberately when changing protocol compatibility. The backend advertises its supported range at `/api/system/compatibility`.

### Stable feed hosting

GitHub can serve the published `latest.json` release asset via its stable latest-release download URL. For Gitea, or a dedicated updates domain, run the included service behind an HTTPS reverse proxy:

```bash
LUMINA_RELEASE_API=https://gitea.example.com/api/v1 \
LUMINA_RELEASE_REPOSITORY=owner/LuminaVault \
node scripts/desktop/feed-server.mjs
```

It listens on `127.0.0.1:9081/latest.json`, resolves the latest non-draft release, validates the complete manifest and caches it for one minute. Set `LUMINA_UPDATE_URL` to the public HTTPS reverse-proxy URL before building clients. `LUMINA_FEED_HOST` and `LUMINA_FEED_PORT` are configurable. An optional server-side API token stays on the configured API origin; release assets themselves must be publicly downloadable. The feed contains URLs/signatures only, never publisher credentials. Publishing the completed release makes the new feed visible on the next refresh.

## Verification

`desktop-verify.yml` runs sidecar lifecycle tests and native host guards without signing secrets on Linux and Windows in GitHub, and Linux in Gitea. GitHub verifies backend/frontend tests, lint, notices, browser flows and container health before publishing images or building installers; each native build runs the sidecar smoke test and Rust guards. Gitea repeats the backend/frontend tests on every OS as well. The smoke test covers registration, transport/CORS, locks, encrypted snapshot verification, restart, EOF shutdown, interrupted upgrade retry, future-schema refusal, session invalidation and explicit restore. Rust tests verify real signed test bytes and reject tampering or a spoofed version. Frontend tests exercise bootstrap, stable credential identity and update/write exclusion.

Windows library tests require the Common Controls v6 manifest. `tauri-build` 2.8 or later embeds it in test executables as well as the app; older versions can fail before running any tests with `0xc0000139` (`STATUS_ENTRYPOINT_NOT_FOUND`). Keep the compatible Tauri runtime and build dependency versions together when updating the lockfile.

Platform signing/notarization and full installer upgrades must pass on the configured native runners before publishing; a Linux build cannot establish those results for macOS or Windows.

## Other desktop features

The tray offers Open, Notifications, New expense and Quit, with an unread count. Window bounds persist. Native notifications and export save dialogs remain available. Ctrl+K / Cmd+K opens commands. Display preferences control formatting, display currency, receipt language and balance privacy; accounting remains CHF-based. The web build's service worker caches static assets only and is disabled inside Tauri.
