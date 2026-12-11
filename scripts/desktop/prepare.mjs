// Build one self-contained sidecar for the current native release target.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, copyFileSync, cpSync, chmodSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const tauri = path.join(root, 'LuminaVault-Frontend/src-tauri');
const version = JSON.parse(readFileSync(path.join(tauri, 'tauri.conf.json'))).version;
const host = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (.+)$/m)[1];
const target = process.env.TAURI_ENV_TARGET_TRIPLE || process.env.LUMINA_BUILD_TARGET || host;
const rids = { 'x86_64-unknown-linux-gnu': 'linux-x64', 'x86_64-pc-windows-msvc': 'win-x64', 'aarch64-apple-darwin': 'osx-arm64', 'x86_64-apple-darwin': 'osx-x64' };
if (!rids[target]) throw new Error(`Unsupported desktop target: ${target}`);
if (target !== host) throw new Error('Build desktop releases on a native runner for the target architecture.');
const output = path.join(root, 'artifacts/desktop', target);
execFileSync('dotnet', ['publish', path.join(root, 'LuminaVault-Backend/LuminaVault-Backend.csproj'), '-c', 'Release', '-r', rids[target], '--self-contained', 'true', '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true', '-p:PublishTrimmed=false', '-p:DebugType=None', `-p:Version=${version}`, '-o', output], { stdio: 'inherit' });
const binaries = path.join(tauri, 'binaries');
const resources = path.join(tauri, 'resources/backend');
mkdirSync(binaries, { recursive: true }); mkdirSync(resources, { recursive: true });
const suffix = target.includes('windows') ? '.exe' : '';
const binary = path.join(binaries, `luminavault-backend-${target}${suffix}`);
copyFileSync(path.join(output, `LuminaVault-Backend${suffix}`), binary);
if (!suffix) chmodSync(binary, 0o755);
copyFileSync(path.join(root, 'LuminaVault-Backend/appsettings.json'), path.join(resources, 'appsettings.json'));
for (const name of readdirSync(output)) if (/license|notice/i.test(name)) cpSync(path.join(output, name), path.join(resources, name), { recursive: true });
// Runtime packs are redistributed too; retain their own license and third-party notices.
const assets = JSON.parse(readFileSync(path.join(root, 'LuminaVault-Backend/obj/project.assets.json')));
for (const pack of assets.project.frameworks['net10.0'].downloadDependencies ?? []) {
  if (!/^Microsoft\.(NETCore|AspNetCore)\.App\.Runtime\./i.test(pack.name)) continue;
  const packVersion = pack.version.match(/\[([^,]+)/)[1];
  const packageRoot = Object.keys(assets.packageFolders).map(folder => path.join(folder, pack.name.toLowerCase(), packVersion)).find(folder => {
    try { return readdirSync(folder).length > 0; } catch { return false; }
  });
  if (!packageRoot) throw new Error(`Missing runtime notices for ${pack.name}`);
  const destination = path.join(resources, 'licenses', `${pack.name}-${packVersion}`);
  mkdirSync(destination, { recursive: true });
  for (const name of readdirSync(packageRoot)) if (/license|notice/i.test(name)) cpSync(path.join(packageRoot, name), path.join(destination, name), { recursive: true });
}
writeFileSync(path.join(resources, 'release.json'), JSON.stringify({ version, apiVersion: 1, target }, null, 2));
console.log(`Prepared LuminaVault ${version}: ${target}`);
