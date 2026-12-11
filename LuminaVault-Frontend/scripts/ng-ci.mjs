import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const ngBin = path.join(root, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');

const result = spawnSync(process.execPath, [ngBin, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, CI: 'true' },
});

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
