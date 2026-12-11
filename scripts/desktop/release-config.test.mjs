import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { nativeMatrix, releaseVersion, updaterEnabled } from './release-config.mjs';
import { readFileSync } from 'node:fs';
const root = fileURLToPath(new URL('../../', import.meta.url));

test('locked Tauri Rust and JavaScript API versions share a major/minor release', () => {
  const cargo = readFileSync(new URL('../../LuminaVault-Frontend/src-tauri/Cargo.lock', import.meta.url), 'utf8');
  const rustVersion = cargo.match(/\[\[package\]\]\nname = "tauri"\nversion = "([^"]+)"/)[1];
  const npm = JSON.parse(readFileSync(new URL('../../LuminaVault-Frontend/package-lock.json', import.meta.url)));
  const apiVersion = npm.packages['node_modules/@tauri-apps/api'].version;
  assert.equal(apiVersion.split('.').slice(0, 2).join('.'), rustVersion.split('.').slice(0, 2).join('.'),
    `Tauri API ${apiVersion} must match Rust ${rustVersion}; update both lockfiles together`);
});

test('unsigned release is explicit and incomplete signing configuration fails closed', () => {
  assert.equal(updaterEnabled({}, true), false);
  assert.throws(() => updaterEnabled({}), /Set LUMINA_UPDATE_URL/);
  assert.throws(() => updaterEnabled({ LUMINA_UPDATE_PUBLIC_KEY: 'public' }, true), /together/);
  assert.throws(() => updaterEnabled({ TAURI_SIGNING_PRIVATE_KEY: 'private' }, true), /together/);
  const signed = { LUMINA_UPDATE_URL: 'https://example.com/latest.json', LUMINA_UPDATE_PUBLIC_KEY: 'public', TAURI_SIGNING_PRIVATE_KEY: 'private' };
  assert.equal(updaterEnabled(signed, true), true);
  assert.throws(() => updaterEnabled({ ...signed, LUMINA_UPDATE_URL: 'http://example.com/feed' }, true), /HTTPS/);
  assert.throws(() => updaterEnabled({ ...signed, LUMINA_UPDATE_URL: 'https://user:password@example.com/feed' }, true), /credentials/);
});
test('default matrix builds AppImage and EXE; opting in adds both macOS architectures', () => {
  assert.deepEqual(nativeMatrix().include.map(row => row.target), ['x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc']);
  assert.equal(nativeMatrix(true).include.length, 4);
});
test('release tag must match the versions of every shipped component', () => {
  const version = JSON.parse(readFileSync(new URL('../../LuminaVault-Frontend/package.json', import.meta.url))).version;
  assert.equal(releaseVersion(root, `v${version}`), version);
  assert.throws(() => releaseVersion(root, 'v999.0.0'), /matching/);
  assert.throws(() => releaseVersion(root, 'main'), /matching/);
});
