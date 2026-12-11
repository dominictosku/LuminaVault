import { readFileSync } from 'node:fs';
import path from 'node:path';

export function releaseVersion(root, tag) {
  const version = JSON.parse(readFileSync(path.join(root, 'LuminaVault-Frontend/src-tauri/tauri.conf.json'))).version;
  if (!/^\d+\.\d+\.\d+$/.test(version) || tag !== `v${version}`) throw new Error('Use an existing vX.Y.Z tag matching the desktop version.');
  for (const [file, expression] of [
    ['LuminaVault-Frontend/src-tauri/Cargo.toml', /^version = "([^"]+)"/m],
    ['LuminaVault-Backend/LuminaVault-Backend.csproj', /<Version>([^<]+)<\/Version>/],
  ]) if (readFileSync(path.join(root, file), 'utf8').match(expression)?.[1] !== version) throw new Error(`Version mismatch: ${file}`);
  for (const file of ['package.json', 'package-lock.json']) {
    const data = JSON.parse(readFileSync(path.join(root, 'LuminaVault-Frontend', file)));
    if (data.version !== version || (data.packages && data.packages[''].version !== version)) throw new Error(`Version mismatch: ${file}`);
  }
  return version;
}

export function updaterEnabled(env, allowUnsigned = false) {
  const publicKey = !!env.LUMINA_UPDATE_PUBLIC_KEY?.trim();
  const privateKey = !!env.TAURI_SIGNING_PRIVATE_KEY?.trim();
  if (!publicKey && !privateKey && allowUnsigned) return false;
  if (!publicKey || !privateKey || !env.LUMINA_UPDATE_URL?.trim()) throw new Error('Set LUMINA_UPDATE_URL, LUMINA_UPDATE_PUBLIC_KEY and TAURI_SIGNING_PRIVATE_KEY together, or leave both keys unset for manual-install builds.');
  const url = new URL(env.LUMINA_UPDATE_URL);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Update endpoint must use public HTTPS without embedded credentials.');
  return true;
}

export function nativeMatrix(includeMac = false) {
  const include = [
    { runner: 'ubuntu-24.04', target: 'x86_64-unknown-linux-gnu', suffix: '', name: 'Linux AppImage' },
    { runner: 'windows-2022', target: 'x86_64-pc-windows-msvc', suffix: '.exe', name: 'Windows EXE' },
  ];
  if (includeMac) include.push(
    { runner: 'macos-15', target: 'aarch64-apple-darwin', suffix: '', name: 'macOS Apple silicon' },
    { runner: 'macos-15-intel', target: 'x86_64-apple-darwin', suffix: '', name: 'macOS Intel' },
  );
  return { include };
}

export function validateSigningKeys(env) {
    for (const name of [
        'LUMINA_UPDATE_PUBLIC_KEY',
        'TAURI_SIGNING_PRIVATE_KEY'
    ]) {
        const value = env[name]?.trim();

        if (!value) {
            throw new Error(`${name} is missing.`);
        }

        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
            throw new Error(`${name} is not valid Base64.`);
        }

        const decoded = Buffer.from(value, 'base64');

        if (decoded.toString('base64') !== value) {
            throw new Error(`${name} has invalid Base64 encoding.`);
        }

        if (!decoded.toString('utf8').startsWith('untrusted comment:')) {
            throw new Error(`${name} has an invalid Minisign format.`);
        }
    }

    console.log('Signing key formats validated successfully.');
}