import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { tap } from 'rxjs';

const versions = new Map<string, string>();
export const versionInterceptor: HttpInterceptorFn = (request, next) => {
  const path = request.url.split('?')[0].replace(/\/$/, '');
  const collection = /\/api\/(?:items|finance\/(?:transactions|subscriptions))$/.test(path);
  const resource = /\/api\/(?:items|finance\/(?:transactions|subscriptions))\/\d+$/.test(path);
  const bodyVersion =
    request.body && typeof request.body === 'object' && 'version' in request.body
      ? request.body.version
      : null;
  const version = typeof bodyVersion === 'string' ? bodyVersion : versions.get(path);
  const outgoing =
    resource && version && ['PUT', 'PATCH', 'DELETE'].includes(request.method)
      ? request.clone({ setHeaders: { 'If-Match': `"${version}"` } })
      : request;
  return next(outgoing).pipe(
    tap((event) => {
      if (!(event instanceof HttpResponse)) return;
      if (/\/api\/auth\//.test(path)) versions.clear();
      const remember = (value: unknown, base: string) => {
        if (
          value &&
          typeof value === 'object' &&
          'id' in value &&
          'version' in value &&
          typeof value.version === 'string'
        )
          versions.set(`${base}/${value.id}`, value.version);
      };
      if (collection) {
        const body = event.body as { items?: unknown[] } | unknown[] | null;
        for (const value of Array.isArray(body) ? body : (body?.items ?? [])) remember(value, path);
      } else if (resource) {
        if (request.method === 'DELETE') versions.delete(path);
        else remember(event.body, path.slice(0, path.lastIndexOf('/')));
      }
    }),
  );
};
