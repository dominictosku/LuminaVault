// GitHub/Gitea REST publication. Artifacts are uploaded to a draft; latest.json is attached last.
// No overwrite: failed drafts may be deleted explicitly before retrying. Never mutate an existing release.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
const { LUMINA_RELEASE_API: api, LUMINA_RELEASE_TOKEN: token, LUMINA_RELEASE_REPOSITORY: repository, LUMINA_RELEASE_TAG: tag, LUMINA_RELEASE_PROVIDER: provider = 'gitea' } = process.env;
if (!api?.startsWith('https://') || !token || !/^[\w.-]+\/[\w.-]+$/.test(repository || '') || !/^v\d+\.\d+\.\d+$/.test(tag || '') || !['github', 'gitea'].includes(provider)) throw new Error('Configure the HTTPS release API, token, owner/repository, vX.Y.Z tag and provider.');
const directory = process.argv[2];
if (!directory) throw new Error('Pass the assembled release directory.');
const feed = JSON.parse(readFileSync(path.join(directory, 'latest.json')));
if (`v${feed.version}` !== tag || Object.keys(feed.platforms).length !== 4) throw new Error('Release manifest does not match the tag or complete platform matrix.');
const headers = { Authorization: `${provider === 'github' ? 'Bearer' : 'token'} ${token}`, Accept: 'application/json' };
async function request(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers }, redirect: 'error', signal: AbortSignal.timeout(600000) });
  if (!response.ok) throw new Error(`Release API failed (${response.status}); the feed has not been promoted. Inspect the draft before retrying.`);
  return response.json();
}
const base = `${api.replace(/\/$/, '')}/repos/${repository}/releases`;
const existing = await fetch(`${base}/tags/${encodeURIComponent(tag)}`, { headers, redirect: 'error' });
if (existing.status !== 404) throw new Error('The release already exists, or the API cannot confirm that the tag is unused. Refusing to overwrite.');
const release = await request(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag_name: tag, name: `LuminaVault ${feed.version}`, draft: true, prerelease: false, body: `Desktop release ${feed.version}. Includes the matching local backend. See SHA256SUMS for artifact checksums.` }) });
const files = readdirSync(directory).filter(name => name !== 'latest.json').sort();
files.push('latest.json');
const uploaded = new Map();
for (const name of files) {
  const bytes = readFileSync(path.join(directory, name));
  let asset;
  if (provider === 'github') {
    const upload = new URL(release.upload_url.replace(/\{.*$/, ''));
    // The API supplies GitHub's upload host. Do not forward the token to an unrelated origin.
    const host = new URL(api).hostname;
    if (upload.protocol !== 'https:' || !(upload.hostname === host || (host === 'api.github.com' && upload.hostname === 'uploads.github.com'))) throw new Error('Unexpected upload origin.');
    upload.searchParams.set('name', name);
    asset = await request(upload, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
  } else {
    const body = new FormData(); body.set('attachment', new Blob([bytes]), name);
    asset = await request(`${base}/${release.id}/assets?name=${encodeURIComponent(name)}`, { method: 'POST', body });
  }
  if (asset.size !== bytes.length) throw new Error('Release upload size mismatch. Draft retained; feed not promoted.');
  uploaded.set(name, asset.browser_download_url);
}
for (const platform of Object.values(feed.platforms)) {
  const name = decodeURIComponent(new URL(platform.url).pathname.split('/').pop());
  const predictableGiteaUrl = `${api.replace(/\/api\/v1\/?$/, '')}/${repository}/releases/download/${tag}/${encodeURIComponent(name)}`;
  if (!uploaded.has(name) || (uploaded.get(name) !== platform.url && !(provider === 'gitea' && platform.url === predictableGiteaUrl))) throw new Error('The configured download URL does not match the uploaded release asset. Draft retained.');
}
await request(`${base}/${release.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft: false }) });
console.log(`Published ${tag}. Configure the stable update URL to serve the latest release's latest.json asset.`);
