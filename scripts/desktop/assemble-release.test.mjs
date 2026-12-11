import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

for (const signed of [false, true]) {
  test(`GitHub artifact assembly produces a complete ${signed ? 'signed' : 'unsigned'} release inventory`, () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lumina-assemble-'));
    const input = path.join(root, 'input'), output = path.join(root, 'output');
    const targets = ['x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc'];
    try {
      for (const [index, target] of targets.entries()) {
        const directory = path.join(input, `release-desktop-${target}`);
        mkdirSync(directory, { recursive: true });
        const file = path.join(directory, index === 0 ? 'application.AppImage' : 'installer.exe');
        writeFileSync(file, `native payload ${target}`);
        if (signed) writeFileSync(file + '.sig', Buffer.from('untrusted comment: test\ntrusted comment: timestamp:1\tversion:0.1.0\nsignature').toString('base64'));
      }
      mkdirSync(path.join(input, 'release-source'));
      writeFileSync(path.join(input, 'release-source', 'SOURCE.txt'), 'source revision: test');
      execFileSync(process.execPath, [fileURLToPath(new URL('./assemble-release.mjs', import.meta.url)), input, output], {
        env: { ...process.env, RELEASE_TAG: 'v0.1.0', RELEASE_TARGETS: JSON.stringify(targets), RELEASE_UPDATES: String(signed), RELEASE_DOWNLOAD_BASE: 'https://github.com/example/vault/releases/download/v0.1.0' },
      });
      assert.equal(existsSync(path.join(output, 'latest.json')), signed);
      const inventory = readFileSync(path.join(output, 'SHA256SUMS'), 'utf8').trim().split('\n');
      assert.equal(inventory.length, signed ? 6 : 3); // two packages, source, optionally two signatures + feed
      for (const entry of inventory) {
        const [hash, file] = entry.split('  ');
        assert.equal(createHash('sha256').update(readFileSync(path.join(output, file))).digest('hex'), hash);
      }
      if (signed) {
        const feed = JSON.parse(readFileSync(path.join(output, 'latest.json')));
        for (const platform of Object.values(feed.platforms)) assert.ok(existsSync(path.join(output, new URL(platform.url).pathname.split('/').pop())));
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}
