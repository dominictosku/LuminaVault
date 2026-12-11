import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildFeed, targets } from './feed.mjs';
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'lumina-feed-'));
  for (const [triple, [, extension]] of Object.entries(targets)) {
    const dir = path.join(root, 'input', triple); mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'artifact' + extension), 'test payload');
    writeFileSync(path.join(dir, 'artifact' + extension + '.sig'), Buffer.from('untrusted comment: test\ntrusted comment: timestamp:1\tversion:0.1.0\nsignature').toString('base64'));
  }
  return root;
}
test('feed includes all native targets and unique immutable HTTPS downloads', () => {
  const root = fixture();
  try {
    const feed = buildFeed(path.join(root, 'input'), path.join(root, 'output'), '0.1.0', 'https://example.com/releases/v0.1.0');
    assert.equal(Object.keys(feed.platforms).length, 4);
    assert.equal(new Set(Object.values(feed.platforms).map(p => p.url)).size, 4);
    assert.equal(feed.api_version, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('feed refuses a missing platform, mismatched signed version or insecure URLs', () => {
  const root = fixture();
  try {
    assert.throws(() => buildFeed(path.join(root, 'input'), path.join(root, 'output'), '0.2.0', 'https://example.com'), /version-bound/);
    assert.throws(() => buildFeed(path.join(root, 'input'), path.join(root, 'output'), '0.1.0', 'http://example.com'), /HTTPS/);
    rmSync(path.join(root, 'input', 'aarch64-apple-darwin'), { recursive: true });
    assert.throws(() => buildFeed(path.join(root, 'input'), path.join(root, 'output'), '0.1.0', 'https://example.com'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('selected Linux/Windows matrix supports signed updates without requiring macOS', () => {
  const root = fixture();
  try {
    const selected = ['x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc'];
    for (const triple of ['aarch64-apple-darwin', 'x86_64-apple-darwin']) rmSync(path.join(root, 'input', triple), { recursive: true });
    const feed = buildFeed(path.join(root, 'input'), path.join(root, 'output'), '0.1.0', 'https://example.com/v0.1.0', selected);
    assert.deepEqual(Object.keys(feed.platforms), ['linux-x86_64', 'windows-x86_64']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('unsigned installers are collected without signatures and never advertise an updater feed', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const root = fixture();
  try {
    const selected = ['x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc'];
    for (const triple of selected) rmSync(path.join(root, 'input', triple, 'artifact' + targets[triple][1] + '.sig'));
    buildFeed(path.join(root, 'input'), path.join(root, 'output'), '0.1.0', 'https://example.com/v0.1.0', selected, false);
    assert.equal(existsSync(path.join(root, 'output', 'latest.json')), false);
    assert.ok(readFileSync(path.join(root, 'output', 'SHA256SUMS'), 'utf8').includes('.AppImage'));
    assert.ok(existsSync(path.join(root, 'output', 'LuminaVault_0.1.0_x86_64-pc-windows-msvc.exe')));
    assert.throws(() => buildFeed(path.join(root, 'input'), path.join(root, 'signed'), '0.1.0', 'https://example.com/v0.1.0', selected), /exactly one/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('invalid or duplicate target selections are rejected', () => {
  const root = fixture();
  try {
    for (const selection of [[], ['../escape'], ['x86_64-unknown-linux-gnu', 'x86_64-unknown-linux-gnu']]) {
      assert.throws(() => buildFeed(path.join(root, 'input'), path.join(root, 'output'), '0.1.0', 'https://example.com', selection), /target selection/);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
