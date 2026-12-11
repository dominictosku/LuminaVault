import { readdirSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { buildFeed } from './feed.mjs';
const [input, output] = process.argv.slice(2);
const version = process.env.RELEASE_TAG?.replace(/^v/, '');
const selectedTargets = JSON.parse(process.env.RELEASE_TARGETS || '[]');
const native = path.join(input, 'native');
mkdirSync(native, { recursive: true });
for (const target of selectedTargets) {
  // buildFeed validates names before copying any package; this path is only a local input.
  if (!/^[a-z0-9_-]+$/.test(target)) throw new Error('Invalid native target.');
  const { cpSync } = await import('node:fs');
  cpSync(path.join(input, `release-desktop-${target}`), path.join(native, target), { recursive: true });
}
buildFeed(native, output, version, process.env.RELEASE_DOWNLOAD_BASE, selectedTargets, process.env.RELEASE_UPDATES === 'true');
for (const name of readdirSync(path.join(input, 'release-source'))) copyFileSync(path.join(input, 'release-source', name), path.join(output, name));
// Include installer signatures, feed, source, notices and installers in one inventory.
const checksums = readdirSync(output).filter(name => name !== 'SHA256SUMS').sort().map(name => `${createHash('sha256').update(readFileSync(path.join(output, name))).digest('hex')}  ${name}`);
writeFileSync(path.join(output, 'SHA256SUMS'), checksums.join('\n') + '\n');
