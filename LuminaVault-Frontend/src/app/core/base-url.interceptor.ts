import { HttpInterceptorFn } from '@angular/common/http';
import { resolveApiUrl } from './api-base';

/**
 * Rewrites relative `/api/...` requests against the configured backend server URL
 * (e.g. a remote homelab server in Tauri desktop mode, or same-origin `''` in web mode).
 * Keeps every data-access service using plain `/api/...` paths without repeating URL prefixes.
 */
export const baseUrlInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) {
    return next(req);
  }
  const resolved = resolveApiUrl(req.url);
  return resolved === req.url ? next(req) : next(req.clone({ url: resolved }));
};
