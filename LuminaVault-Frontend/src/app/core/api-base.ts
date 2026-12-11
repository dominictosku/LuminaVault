import { signal } from '@angular/core';

export interface DesktopConnectionIdentity {
  baseUrl: string;
  credentialId: string;
  transportSecret: string;
  mode: string;
}
let desktopConnection: DesktopConnectionIdentity | null = null;
export function setDesktopConnection(connection: DesktopConnectionIdentity | null): void {
  desktopConnection = connection;
  serverUrlSignal.set(connection?.baseUrl ?? getConfiguredServerUrl());
}
export function isLocalVault(): boolean {
  return desktopConnection?.mode === 'local';
}
export function credentialIdentity(server = getConfiguredServerUrl()): string {
  return desktopConnection?.baseUrl === server ? desktopConnection.credentialId : server;
}
export function localTransportHeaders(
  url = `${getConfiguredServerUrl()}/api/`,
): Record<string, string> {
  const connection = desktopConnection;
  return connection?.mode === 'local' &&
    connection.transportSecret &&
    url.startsWith(`${connection.baseUrl}/api/`)
    ? { 'X-Lumina-Local-Secret': connection.transportSecret }
    : {};
}

// Stored server URL key in localStorage.
export const SERVER_URL_STORAGE_KEY = 'luminavault_server_url';

/**
 * Checks whether the application is running inside the Tauri v2 desktop environment.
 */
export function isTauriEnvironment(): boolean {
  return (
    typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

/**
 * Reads the configured backend server URL from storage.
 * - If a custom URL has been set in localStorage, returns that (stripped of trailing slashes).
 * - If running in Tauri desktop without an explicit URL, defaults to 'http://localhost:5256'.
 * - In web/browser mode without an override, returns '' (empty string for same-origin proxy).
 */
export function getConfiguredServerUrl(): string {
  if (desktopConnection) return desktopConnection.baseUrl;
  if (typeof window === 'undefined') return '';
  const stored = localStorage.getItem(SERVER_URL_STORAGE_KEY);
  if (stored && stored.trim()) {
    return stored.trim().replace(/\/+$/, '');
  }
  if (isTauriEnvironment()) {
    return 'http://localhost:5256';
  }
  return '';
}

const serverUrlSignal = signal<string>(getConfiguredServerUrl());

/**
 * Reactive signal mirroring the active backend server URL so zoneless computed()
 * expressions stay up to date when the user saves or resets the server address.
 */
export const configuredServerUrl = serverUrlSignal.asReadonly();

/**
 * Persists or clears the backend server URL and updates the reactive signal.
 * Passing an empty string removes the custom override.
 */
export function setConfiguredServerUrl(url: string): void {
  if (typeof window === 'undefined') return;
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean) {
    localStorage.removeItem(SERVER_URL_STORAGE_KEY);
  } else {
    localStorage.setItem(SERVER_URL_STORAGE_KEY, clean);
  }
  serverUrlSignal.set(getConfiguredServerUrl());
}

/** Resolves an API path (e.g. `/api/items/1/model`) against the configured server URL. */
export function resolveApiUrl(path: string): string {
  const base = getConfiguredServerUrl();
  if (!base) return path;
  if (/^https?:\/\//i.test(path)) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Tests connection to a LuminaVault server endpoint.
 */
export async function testServerConnection(url?: string): Promise<{
  success: boolean;
  message: string;
  hasUser?: boolean;
}> {
  const target = (url !== undefined ? url : getConfiguredServerUrl()).trim().replace(/\/+$/, '');
  const baseUrl =
    target || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5256');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(`${baseUrl}/api/auth/status`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...localTransportHeaders(`${baseUrl}/api/auth/status`),
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { hasUser?: unknown };
      return {
        success: true,
        message: 'Connected successfully to LuminaVault server.',
        hasUser: typeof data?.hasUser === 'boolean' ? data.hasUser : undefined,
      };
    }
    return {
      success: false,
      message: `Server returned status ${res.status}: ${res.statusText}`,
    };
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    const errorObj = err instanceof Error ? err : null;
    if (errorObj?.name === 'AbortError') {
      return { success: false, message: 'Connection timed out after 6 seconds.' };
    }
    return {
      success: false,
      message:
        errorObj?.message ||
        'Could not reach server. Check the address and ensure the server is running.',
    };
  }
}

const apiBaseTarget = {
  toString: () => getConfiguredServerUrl(),
  valueOf: () => getConfiguredServerUrl(),
  [Symbol.toPrimitive]: () => getConfiguredServerUrl(),
};

/**
 * Dynamic API base URL for legacy callers using template literals (`${API_BASE}/api/...`).
 * Prefer `resolveApiUrl()` for new code.
 */
export const API_BASE: string = new Proxy(apiBaseTarget, {
  get(target, prop, receiver) {
    if (prop in target) {
      return Reflect.get(target, prop, receiver);
    }
    const current = getConfiguredServerUrl();
    const val = Reflect.get(Object(current), prop);
    if (typeof val === 'function') {
      return val.bind(current);
    }
    return val;
  },
}) as unknown as string;

export function isInsecureRemoteServer(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}
