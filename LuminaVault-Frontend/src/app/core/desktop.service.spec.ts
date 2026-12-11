import { TestBed } from '@angular/core/testing';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopConnection, DesktopService } from './desktop.service';
import {
  credentialIdentity,
  getConfiguredServerUrl,
  localTransportHeaders,
  setDesktopConnection,
} from './api-base';
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
const connection: DesktopConnection = {
  mode: 'local',
  status: 'ready',
  baseUrl: 'http://127.0.0.1:51234',
  credentialId: 'local-vault:test',
  transportSecret: 'private-launch-token',
  dataDirectory: '/vault',
  snapshots: [],
  autoCheck: false,
  updateConfigured: true,
  selfUpdateSupported: true,
};
describe('desktop bootstrap and update safety', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invoke.mockReset();
    localStorage.clear();
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    TestBed.configureTestingModule({});
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    setDesktopConnection(null);
    TestBed.resetTestingModule();
  });
  it('uses the runtime URL without persisting the transport secret and keeps the vault identity across ports', async () => {
    invoke.mockResolvedValue(connection);
    await TestBed.inject(DesktopService).initialize();
    expect(getConfiguredServerUrl()).toBe(connection.baseUrl);
    expect(credentialIdentity()).toBe('local-vault:test');
    expect(localTransportHeaders()).toEqual({ 'X-Lumina-Local-Secret': 'private-launch-token' });
    expect(localTransportHeaders('https://other.example/api/items')).toEqual({});
    expect(localTransportHeaders(`${connection.baseUrl}.evil.example/api/items`)).toEqual({});
    expect(localStorage.length).toBe(0);
    setDesktopConnection({ ...connection, baseUrl: 'http://127.0.0.1:52345' });
    expect(credentialIdentity()).toBe('local-vault:test');
  });
  it('keeps a failed backend on the recovery screen', async () => {
    invoke.mockResolvedValue({
      ...connection,
      status: 'failed',
      error: 'Migration needs recovery',
    });
    const desktop = TestBed.inject(DesktopService);
    await desktop.initialize();
    expect(desktop.blocked()).toBe(true);
    expect(desktop.connection()?.error).toBe('Migration needs recovery');
  });
  it('blocks installation while a write or import is active', async () => {
    const desktop = TestBed.inject(DesktopService);
    desktop.activeWrites.set(1);
    await desktop.install();
    expect(invoke).not.toHaveBeenCalled();
    expect(desktop.error()).toContain('import');
    expect(desktop.installing()).toBe(false);
  });
  it('reports signature/offline errors and clears the busy state', async () => {
    invoke.mockRejectedValueOnce('Update signature invalid').mockResolvedValueOnce(connection);
    const desktop = TestBed.inject(DesktopService);
    await desktop.install();
    expect(desktop.error()).toBe('Update signature invalid');
    expect(desktop.installing()).toBe(false);
    expect(desktop.busy()).toBe(false);
  });
  it('does not put a transport header on remote requests', () => {
    setDesktopConnection({ ...connection, mode: 'remote', transportSecret: '' });
    expect(localTransportHeaders()).toEqual({});
  });
});
