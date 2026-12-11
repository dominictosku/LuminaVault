// Native release entry point. Secrets are environment variables, never configuration files.
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { releaseVersion, updaterEnabled } from './release-config.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const frontend = path.join(root, 'LuminaVault-Frontend');
const allowUnsigned = process.env.LUMINA_ALLOW_UNSIGNED === 'true';
releaseVersion(root, process.env.LUMINA_RELEASE_TAG);
const signedUpdates = updaterEnabled(process.env, allowUnsigned);
const config = {
    bundle: {
        createUpdaterArtifacts: signedUpdates
    }
};

if (signedUpdates) {
    config.plugins = {
        updater: {
            pubkey: process.env.LUMINA_UPDATE_PUBLIC_KEY.trim(),
            endpoints: [
                process.env.LUMINA_UPDATE_URL.trim()
            ]
        }
    };
}
let bundles;
if (process.platform === 'darwin') {
  for (const name of ['APPLE_SIGNING_IDENTITY', 'APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD', 'APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID']) {
    if (!process.env[name]) throw new Error(`Set ${name} for signed, notarized macOS releases.`);
  }
  bundles = 'app,dmg';
} else if (process.platform === 'win32') {
  if (!process.env.LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT && !allowUnsigned) throw new Error('Import a code-signing certificate and set LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT.');
  if (process.env.LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT) config.bundle.windows = { certificateThumbprint: process.env.LUMINA_WINDOWS_CERTIFICATE_THUMBPRINT, digestAlgorithm: 'sha256', timestampUrl: process.env.LUMINA_WINDOWS_TIMESTAMP_URL || 'http://timestamp.digicert.com' };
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
