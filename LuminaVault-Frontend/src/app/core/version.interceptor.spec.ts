import { HttpHandlerFn, HttpRequest, HttpResponse } from '@angular/common/http';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { versionInterceptor } from './version.interceptor';

function respond(request: HttpRequest<unknown>, body: unknown) {
  versionInterceptor(request, () => of(new HttpResponse({ body }))).subscribe();
}
function forwarded(request: HttpRequest<unknown>) {
  let captured = request;
  const next: HttpHandlerFn = (req) => {
    captured = req;
    return of(new HttpResponse());
  };
  versionInterceptor(request, next).subscribe();
  return captured;
}
describe('resource versions', () => {
  beforeEach(() => respond(new HttpRequest('POST', '/api/auth/login', {}), {}));
  it('uses the version captured by the form even after a background list refresh', () => {
    respond(new HttpRequest('GET', '/api/items'), { items: [{ id: 7, version: 'new' }] });
    const request = forwarded(
      new HttpRequest('PUT', '/api/items/7', { name: 'Edit', version: 'old' }),
    );
    expect(request.headers.get('If-Match')).toBe('"old"');
  });
  it('protects deletes with the last read version and clears versions at login', () => {
    respond(new HttpRequest('GET', '/api/finance/subscriptions'), [{ id: 2, version: 'v2' }]);
    expect(
      forwarded(new HttpRequest('DELETE', '/api/finance/subscriptions/2')).headers.get('If-Match'),
    ).toBe('"v2"');
    respond(new HttpRequest('POST', '/api/auth/login', {}), {});
    expect(
      forwarded(new HttpRequest('DELETE', '/api/finance/subscriptions/2')).headers.has('If-Match'),
    ).toBe(false);
  });
  it('does not send resource preconditions to unrelated endpoints', () => {
    const request = forwarded(new HttpRequest('POST', '/api/auth/refresh', { version: 'v1' }));
    expect(request.headers.has('If-Match')).toBe(false);
  });
});
