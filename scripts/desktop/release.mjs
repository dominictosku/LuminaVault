// Native release entry point. Secrets are environment variables, never configuration files.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const frontend = path.join(root, 'LuminaVault-Frontend');
const version = JSON.parse(readFileSync(path.join(frontend, 'src-tauri/tauri.conf.json'))).version;
const expectedTag = process.env.LUMINA_RELEASE_TAG;
if (expectedTag && expectedTag !== `v${version}`) throw new Error('Release tag and desktop version differ.');
for (const [file, expression] of [
  ['LuminaVault-Frontend/src-tauri/Cargo.toml', /^version = "([^"]+)"/m],
  ['LuminaVault-Backend/LuminaVault-Backend.csproj', /<Version>([^<]+)<\/Version>/],
]) if (readFileSync(path.join(root, file), 'utf8').match(expression)?.[1] !== version) throw new Error(`Version mismatch: ${file}`);
if (JSON.parse(readFileSync(path.join(frontend, 'package.json'))).version !== version) throw new Error('Frontend version mismatch.');
for (const name of ['LUMINA_UPDATE_URL', 'LUMINA_UPDATE_PUBLIC_KEY', 'TAURI_SIGNING_PRIVATE_KEY']) {
  if (!process.env[name]?.trim()) throw new Error(`Set ${name} in the release environment.`);
}
if (new URL(process.env.LUMINA_UPDATE_URL).protocol !== 'https:') throw new Error('Update endpoint must use HTTPS.');
const config = { bundle: { createUpdaterArtifacts: true } };
let bundles;
if (process.platform === 'darwin') {
  for (const name of ['APPLE_SIGNING_IDENTITY', 'APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD', 'APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID']) {
    if (!process.env[name]) throw new Error(`Set ${name} for signed, notarized macOS releases.`);
  }
  bundles = 'app,dmg';
} else if (process.platform === 'win32') {
  if (!process.env.LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT) throw new Error('Import a code-signing certificate and set LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT.');
  config.bundle.windows = { certificateThumbprint: process.env.LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT, digestAlgorithm: 'sha256', timestampUrl: process.env.LUMINA_WINDOWS_TIMESTAMP_URL || 'http://timestamp.digicert.com' };
  bundles = 'nsis';
} else if (process.platform === 'linux') {
  bundles = 'appimage,deb,rpm';
} else { throw new Error('Unsupported release platform.'); }
const overlay = path.join(root, 'artifacts', 'desktop-release-config.json');
const { mkdirSync } = await import('node:fs');
mkdirSync(path.dirname(overlay), { recursive: true });
writeFileSync(overlay, JSON.stringify(config));
// Invoke the installed CLI directly: avoids shell parsing and uses the lockfile version.
execFileSync(process.execPath, [path.join(frontend, 'node_modules/@tauri-apps/cli/tauri.js'), 'build', '--config', overlay, '--bundles', bundles], { cwd: frontend, stdio: 'inherit' });
