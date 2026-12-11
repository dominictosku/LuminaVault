// Optional stable feed for public GitHub/Gitea release assets. Put it behind your HTTPS reverse proxy.
import http from 'node:http';
const { LUMINA_RELEASE_API: api, LUMINA_RELEASE_REPOSITORY: repository, LUMINA_RELEASE_TOKEN: token } = process.env;
if (!api?.startsWith('https://') || !/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw new Error('Configure LUMINA_RELEASE_API and LUMINA_RELEASE_REPOSITORY.');
let cached, expires = 0, loading;
async function load() {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const response = await fetch(`${api.replace(/\/$/, '')}/repos/${repository}/releases/latest`, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Latest release unavailable');
  const release = await response.json();
  const asset = release.assets?.find(asset => asset.name === 'latest.json');
  if (release.draft || release.prerelease || !asset?.browser_download_url?.startsWith('https://')) throw new Error('No published desktop feed');
  // Authentication stays on the configured API origin. Release assets must be publicly downloadable.
  const result = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(15000) });
  if (!result.ok) throw new Error('Release feed unavailable');
  const text = await result.text();
  if (text.length > 256 * 1024) throw new Error('Oversized feed');
  const manifest = JSON.parse(text);
  const platforms = Object.keys(manifest.platforms ?? {});
  const complete = platforms.includes('linux-x86_64') && platforms.includes('windows-x86_64') &&
    (platforms.length === 2 || (platforms.length === 4 && platforms.includes('darwin-aarch64') && platforms.includes('darwin-x86_64')));
  if (`v${manifest.version}` !== release.tag_name || !complete) throw new Error('Incomplete release feed');
  cached = text; expires = Date.now() + 60000;
  return cached;
}
http.createServer(async (request, response) => {
  if (request.url !== '/latest.json' || !['GET', 'HEAD'].includes(request.method)) { response.writeHead(404).end(); return; }
  try {
    if (!cached || Date.now() >= expires) {
      loading ??= load().finally(() => { loading = undefined; });
      await loading;
    }
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' });
    response.end(request.method === 'HEAD' ? undefined : cached);
  } catch {
    response.writeHead(503, { 'Cache-Control': 'no-store' }).end('Release feed temporarily unavailable');
  }
}).listen(Number(process.env.LUMINA_FEED_PORT || 9081), process.env.LUMINA_FEED_HOST || '127.0.0.1', () => console.log('Desktop feed service ready'));
