import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { ProtectedMediaService } from './protected-media.service';
import { setConfiguredServerUrl } from './api-base';

describe('session restoration', () => {
  let auth: AuthService;
  let http: HttpTestingController;
  beforeEach(() => {
    setConfiguredServerUrl('');
    localStorage.setItem('lv_token', 'legacy-long-lived-token');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: ProtectedMediaService, useValue: { clearCache: vi.fn() } },
      ],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    setConfiguredServerUrl('');
    TestBed.resetTestingModule();
  });
  it('discards legacy persisted tokens and coalesces concurrent refreshes', async () => {
    expect(localStorage.getItem('lv_token')).toBeNull();
    const first = firstValueFrom(auth.refresh());
    const second = firstValueFrom(auth.refresh());
    await Promise.resolve();
    const request = http.expectOne('/api/auth/refresh');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.headers.get('X-Lumina-Client')).toBe('web');
    request.flush({ token: 'short-lived', username: 'owner' });
    await Promise.all([first, second]);
    expect(auth.token()).toBe('short-lived');
    expect(localStorage.getItem('lv_token')).toBeNull();
  });
  it('does not expose an existing token after switching servers', async () => {
    await auth.accept({ token: 'server-a-token', username: 'owner' });
    setConfiguredServerUrl('https://another-vault.example');
    expect(auth.token()).toBeNull();
    expect(auth.isAuthenticated()).toBe(false);
  });
  it('does not resurrect a session when refresh completes after logout', async () => {
    const refresh = firstValueFrom(auth.refresh()).catch(() => null);
    await Promise.resolve();
    const request = http.expectOne('/api/auth/refresh');
    auth.logout(false);
    request.flush({ token: 'stale-response', username: 'owner' });
    expect(await refresh).toBeNull();
    expect(auth.token()).toBeNull();
  });
  it('discards a login response received after switching servers', async () => {
    const login = firstValueFrom(auth.login('owner', 'password')).catch(() => null);
    const request = http.expectOne('/api/auth/login');
    setConfiguredServerUrl('https://another-vault.example');
    request.flush({ token: 'original-server-token', username: 'owner' });
    expect(await login).toBeNull();
    expect(auth.token()).toBeNull();
  });
});
