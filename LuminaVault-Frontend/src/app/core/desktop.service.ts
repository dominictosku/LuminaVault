import { Injectable, computed, signal } from '@angular/core';
import { isTauriEnvironment, SERVER_URL_STORAGE_KEY, setDesktopConnection } from './api-base';

export interface DesktopConnection {
  mode: 'choose' | 'local' | 'remote';
  status: 'ready' | 'failed' | 'stopped';
  baseUrl: string;
  credentialId: string;
  transportSecret: string;
  error?: string;
  dataDirectory: string;
  snapshots: { name: string; createdAt: number }[];
  autoCheck: boolean;
  updateConfigured: boolean;
  selfUpdateSupported: boolean;
}
export interface DesktopUpdate {
  available: boolean;
  version?: string;
  notes?: string;
}
export interface UpdateProgress {
  phase: string;
  downloaded?: number;
  total?: number;
}

@Injectable({ providedIn: 'root' })
export class DesktopService {
  readonly enabled = isTauriEnvironment();
  readonly connection = signal<DesktopConnection | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly installing = signal(false);
  readonly activeWrites = signal(0);
  readonly update = signal<DesktopUpdate | null>(null);
  readonly progress = signal<UpdateProgress | null>(null);
  readonly blocked = computed(() => this.enabled && this.connection()?.status !== 'ready');

  private async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(command, args);
  }
  private accept(connection: DesktopConnection): void {
    this.connection.set(connection);
    setDesktopConnection(connection);
  }
  async initialize(): Promise<void> {
    if (!this.enabled) return;
    await this.operation(async () => {
      this.accept(
        await this.invoke('desktop_initialize', {
          legacyServer: localStorage.getItem(SERVER_URL_STORAGE_KEY),
        }),
      );
      const { listen } = await import('@tauri-apps/api/event');
      await listen<UpdateProgress>('desktop-update-progress', (event) =>
        this.progress.set(event.payload),
      );
      // One service lives for the lifetime of the webview. Poll only while the vault is running.
      window.setInterval(() => {
        if (this.connection()?.mode === 'local' && !this.busy()) {
          void this.invoke<DesktopConnection>('desktop_status')
            .then((state) => this.accept(state))
            .catch(() => {});
        }
      }, 5000);
    });
    if (
      this.connection()?.autoCheck &&
      this.connection()?.updateConfigured &&
      this.connection()?.selfUpdateSupported
    )
      void this.checkUpdate();
  }
  async connect(mode: 'local' | 'remote', remoteUrl = ''): Promise<void> {
    await this.operation(async () => {
      const connection = await this.invoke<DesktopConnection>('desktop_connect', {
        mode,
        remoteUrl,
      });
      this.accept(connection);
      // Recreate all stores and restore the session against the selected vault.
      if (connection.status === 'ready') window.location.reload();
    });
  }
  async recover(snapshot?: string): Promise<void> {
    await this.operation(async () => {
      const connection = await this.invoke<DesktopConnection>('desktop_recover', {
        snapshot: snapshot ?? null,
        confirmation: snapshot ? 'RESTORE' : null,
      });
      this.accept(connection);
      if (connection.status === 'ready') window.location.reload();
    });
  }
  async preferences(autoCheck: boolean): Promise<void> {
    await this.operation(async () => {
      await this.invoke('desktop_preferences', { autoCheck });
      this.connection.update((c) => (c ? { ...c, autoCheck } : c));
    });
  }
  async checkUpdate(): Promise<void> {
    await this.operation(async () => {
      this.update.set(null);
      this.update.set(await this.invoke<DesktopUpdate>('desktop_check_update'));
    });
  }
  async install(): Promise<void> {
    if (this.busy()) return;
    if (this.activeWrites() > 0) {
      this.error.set('Wait for the current save, import or upload to finish before updating.');
      return;
    }
    this.installing.set(true);
    await this.operation(async () => {
      await this.invoke('desktop_install_update');
    });
    this.installing.set(false);
    // An installation failure can leave the backend stopped. Show recovery immediately.
    if (this.enabled) {
      try {
        this.accept(await this.invoke<DesktopConnection>('desktop_status'));
      } catch {
        /* Restarting may disconnect IPC. */
      }
    }
  }
  private async operation(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
  }
}
