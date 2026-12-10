import { HttpRequest, HttpResponse } from '@angular/common/http';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setConfiguredServerUrl } from './api-base';
import { baseUrlInterceptor } from './base-url.interceptor';

describe('baseUrlInterceptor', () => {
  beforeEach(() => {
    localStorage.clear();
    setConfiguredServerUrl('');
  });

  afterEach(() => {
    localStorage.clear();
    setConfiguredServerUrl('');
  });

  it('keeps relative /api/ URLs unchanged in same-origin web mode', () => {
    const next = vi.fn((req: HttpRequest<unknown>) =>
      of(new HttpResponse({ status: 200, url: req.url })),
    );
    baseUrlInterceptor(new HttpRequest('GET', '/api/items'), next).subscribe();

    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0].url).toBe('/api/items');
  });

  it('prepends configured server URL to /api/ requests', () => {
    setConfiguredServerUrl('https://vault.home.lan:8443/');
    const next = vi.fn((req: HttpRequest<unknown>) =>
      of(new HttpResponse({ status: 200, url: req.url })),
    );
    baseUrlInterceptor(new HttpRequest('GET', '/api/finance/accounts'), next).subscribe();

    expect(next.mock.calls[0][0].url).toBe('https://vault.home.lan:8443/api/finance/accounts');
  });

  it('leaves non-API and absolute URLs untouched', () => {
    setConfiguredServerUrl('https://vault.home.lan');
    const next = vi.fn((req: HttpRequest<unknown>) =>
      of(new HttpResponse({ status: 200, url: req.url })),
    );

    baseUrlInterceptor(new HttpRequest('GET', '/models/Cabinet.glb'), next).subscribe();
    baseUrlInterceptor(new HttpRequest('GET', 'https://other.example/data'), next).subscribe();

    expect(next.mock.calls[0][0].url).toBe('/models/Cabinet.glb');
    expect(next.mock.calls[1][0].url).toBe('https://other.example/data');
  });
});
