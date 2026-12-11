// Collect an explicitly selected native matrix. Signed releases also get a Tauri feed.
import { readFileSync, readdirSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export const targets = {
  'x86_64-unknown-linux-gnu': ['linux-x86_64', '.AppImage'],
  'x86_64-pc-windows-msvc': ['windows-x86_64', '.exe'],
  'aarch64-apple-darwin': ['darwin-aarch64', '.app.tar.gz'],
  'x86_64-apple-darwin': ['darwin-x86_64', '.app.tar.gz'],
};
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
}
export function buildFeed(input, output, version, downloadBase, selectedTargets = Object.keys(targets), signed = true) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error('Invalid release version.');
  const base = new URL(downloadBase.endsWith('/') ? downloadBase : downloadBase + '/');
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('A public HTTPS release download base is required.');
  if (!Array.isArray(selectedTargets) || !selectedTargets.length || new Set(selectedTargets).size !== selectedTargets.length || selectedTargets.some(target => !Object.hasOwn(targets, target))) throw new Error('Invalid native release target selection.');
  const platforms = {}, checksums = [];
  mkdirSync(output, { recursive: true });
  for (const triple of selectedTargets) {
    const [platform, updaterExtension] = targets[triple];
    const extension = !signed && platform.startsWith('darwin-') ? '.dmg' : updaterExtension;
    const entries = files(path.join(input, triple));
    const candidates = entries.filter(file => file.endsWith(extension) && (!signed || entries.includes(file + '.sig')));
    if (candidates.length !== 1) throw new Error(`Expected exactly one package for ${triple}.`);
    const artifact = candidates[0];
    let signature;
    if (signed) {
      signature = readFileSync(artifact + '.sig', 'utf8').trim();
      const decoded = Buffer.from(signature, 'base64').toString('utf8');
      const signedVersion = decoded.split('\n').find(line => line.startsWith('trusted comment: '))?.split('\t').find(field => field.startsWith('version:'))?.slice(8);
      if (!decoded.includes('untrusted comment:') || signedVersion !== version) throw new Error(`Missing version-bound signature for ${triple}. Use the current locked Tauri CLI.`);
    }
    const name = `LuminaVault_${version}_${triple}${extension}`;
    copyFileSync(artifact, path.join(output, name));
    if (signed) copyFileSync(artifact + '.sig', path.join(output, name + '.sig'));
    const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
    checksums.push(`${digest}  ${name}`);
    platforms[platform] = { url: new URL(encodeURIComponent(name), base).href, signature };
    // Retain ordinary installers too, outside the updater platform mapping.
    for (const installer of entries.filter(file => file !== artifact && /\.(deb|rpm|dmg)$/.test(file))) {
      const destination = `LuminaVault_${version}_${triple}${path.extname(installer)}`;
      copyFileSync(installer, path.join(output, destination));
      checksums.push(`${createHash('sha256').update(readFileSync(installer)).digest('hex')}  ${destination}`);
    }
  }
  const feed = { version, api_version: 1, notes: `LuminaVault ${version}`, pub_date: new Date().toISOString(), platforms };
  if (signed) writeFileSync(path.join(output, 'latest.json'), JSON.stringify(feed, null, 2) + '\n');
  writeFileSync(path.join(output, 'SHA256SUMS'), checksums.join('\n') + '\n');
  return feed;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, output, version, base] = process.argv.slice(2);
  if (!base) throw new Error('Usage: node scripts/desktop/feed.mjs INPUT OUTPUT VERSION HTTPS_RELEASE_DOWNLOAD_BASE');
  buildFeed(input, output, version, base);
}
