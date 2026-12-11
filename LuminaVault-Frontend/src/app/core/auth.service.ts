import { HttpBackend, HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { concatMap, firstValueFrom, from, map, Observable, shareReplay, finalize } from 'rxjs';
import { AuthApi } from './data-access/auth-api';
import { AuthResponse } from './models';
import {
  configuredServerUrl,
  credentialIdentity,
  isLocalVault,
  localTransportHeaders,
  getConfiguredServerUrl,
  isTauriEnvironment,
  resolveApiUrl,
} from './api-base';
import { ProtectedMediaService } from './protected-media.service';
import { ReferenceCacheBus } from './stores/reference-cache-bus';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(AuthApi);
  private rawHttp = new HttpClient(inject(HttpBackend));
  private router = inject(Router);
  private media = inject(ProtectedMediaService);
  private cacheBus = inject(ReferenceCacheBus);
  private _token = signal<string | null>(null);
  private _username = signal<string | null>(null);
  private refreshInFlight?: Observable<AuthResponse>;
  private generation = 0;
  private tokenServer = signal(getConfiguredServerUrl());
  readonly token = computed(() =>
    this.tokenServer() === configuredServerUrl() ? this._token() : null,
  );
  readonly username = this._username.asReadonly();
  readonly isAuthenticated = computed(() => !!this.token());

  constructor() {
    // Deliberately invalidate legacy month-long credentials on upgrade.
    localStorage.removeItem('lv_token');
    localStorage.removeItem('lv_user');
  }

  async restore(): Promise<void> {
    try {
      await firstValueFrom(this.refresh());
    } catch {
      /* No saved session. */
    }
  }

  login(
    username: string,
    password: string,
    totpCode?: string,
    recoveryCode?: string,
    challengeToken?: string,
  ) {
    const server = getConfiguredServerUrl(),
      generation = this.generation;
    return this.api
      .login(username, password, totpCode, recoveryCode, challengeToken)
      .pipe(concatMap((r) => from(this.accept(r, server, generation)).pipe(map(() => r))));
  }
  register(username: string, password: string, setupSecret?: string) {
    const server = getConfiguredServerUrl(),
      generation = this.generation;
    const request = isLocalVault()
      ? from(
          import('@tauri-apps/api/core').then(({ invoke }) =>
            invoke<AuthResponse>('desktop_register', { username, password }),
          ),
        )
      : this.api.register(username, password, setupSecret);
    return request.pipe(
      concatMap((r) => from(this.accept(r, server, generation)).pipe(map(() => r))),
    );
  }
  changePassword(currentPassword: string, newPassword: string) {
    const server = getConfiguredServerUrl(),
      generation = this.generation;
    return this.api
      .changePassword(currentPassword, newPassword)
      .pipe(concatMap((r) => from(this.accept(r, server, generation)).pipe(map(() => r))));
  }

  refresh(): Observable<AuthResponse> {
    if (!this.refreshInFlight) {
      const generation = this.generation;
      const server = getConfiguredServerUrl();
      const run = async () => {
        const refreshToken = isTauriEnvironment()
          ? await this.keyring('read_credential', server)
          : null;
        const response = await firstValueFrom(
          this.rawHttp.post<AuthResponse>(
            resolveApiUrl('/api/auth/refresh'),
            { refreshToken },
            { withCredentials: !isTauriEnvironment(), headers: this.clientHeaders() },
          ),
        );
        if (generation !== this.generation || server !== getConfiguredServerUrl())
          throw new Error('Session changed.');
        await this.accept(response, server, generation);
        return response;
      };
      // Coordinate tabs so cookie rotation never sends the same credential twice.
      const request = navigator.locks
        ? Promise.resolve(
            navigator.locks.request<Promise<AuthResponse>>(`lumina-refresh:${server}`, run),
          )
        : run();
      this.refreshInFlight = from(request).pipe(
        finalize(() => (this.refreshInFlight = undefined)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.refreshInFlight;
  }

  async accept(
    response: AuthResponse,
    server = getConfiguredServerUrl(),
    generation = this.generation,
  ): Promise<void> {
    if (server !== getConfiguredServerUrl() || generation !== this.generation)
      throw new Error('Session changed.');
    if (isTauriEnvironment() && response.refreshToken)
      await this.keyring('write_credential', server, response.refreshToken);
    if (server !== getConfiguredServerUrl() || generation !== this.generation)
      throw new Error('Session changed.');
    this.tokenServer.set(server);
    this._token.set(response.token);
    this._username.set(response.username);
  }

  logout(revoke = true) {
    const token = this._token();
    const server = getConfiguredServerUrl();
    this.generation++;
    this._token.set(null);
    this._username.set(null);
    if (revoke && token)
      this.rawHttp
        .post(
          resolveApiUrl('/api/auth/logout'),
          {},
          {
            withCredentials: !isTauriEnvironment(),
            headers: { ...this.clientHeaders(), Authorization: `Bearer ${token}` },
          },
        )
        .subscribe({ error: () => {} });
    if (isTauriEnvironment()) void this.keyring('delete_credential', server).catch(() => {});
    this.media.clearCache();
    this.cacheBus.invalidate('all');
    void this.router.navigate(['/login']);
  }

  private clientHeaders() {
    return {
      ...localTransportHeaders(),
      'X-Lumina-Client': isTauriEnvironment() ? 'desktop' : 'web',
    };
  }
  private async keyring(command: string, server: string, secret?: string): Promise<string | null> {
    const identity = credentialIdentity(server);
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string | null>(command, { server: identity, secret });
  }
}
