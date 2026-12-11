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
