import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const directory = await mkdtemp(join(tmpdir(), 'luminavault-e2e-'));
const child = spawn('dotnet', ['run', '--project', '../LuminaVault-Backend', '--no-launch-profile', '--urls', 'http://127.0.0.1:15256'], {
  stdio: 'inherit', env: { ...process.env, LUMINA_DATA_DIR: directory, ASPNETCORE_ENVIRONMENT: 'Development', LUMINA_JWT_KEY: randomBytes(48).toString('hex'), RateLimiting__LoginPermitLimit: '1000' },
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
child.on('exit', async code => { await rm(directory, { recursive: true, force: true }); process.exit(code ?? 0); });
