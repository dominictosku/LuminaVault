import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    nativeMatrix,
    releaseVersion,
    updaterEnabled,
    validateSigningKeys
} from './release-config.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const version = releaseVersion(root, process.env.RELEASE_TAG);
const updates = updaterEnabled(process.env, true);
if (updates) {
    validateSigningKeys(process.env);
}
const matrix = nativeMatrix(process.env.LUMINA_RELEASE_MACOS === 'true');
const targets = matrix.include.map(entry => entry.target);
const outputs = { version, updates, matrix: JSON.stringify(matrix), targets: JSON.stringify(targets) };
if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required.');
for (const [key, value] of Object.entries(outputs)) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
console.log(`Release ${version}: ${targets.length} native targets; ${updates ? 'signed updater artifacts' : 'manual-install artifacts'}.`);
