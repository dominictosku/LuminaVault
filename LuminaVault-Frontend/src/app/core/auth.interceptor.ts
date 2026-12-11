import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError, tap } from 'rxjs';
import { ToastService } from '../shared/toast/toast.service';
import { getConfiguredServerUrl, isTauriEnvironment, localTransportHeaders } from './api-base';
import { AuthService } from './auth.service';

const PUBLIC_AUTH_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/status',
  '/api/auth/refresh',
];

function isApiRequest(url: string): boolean {
  if (url.startsWith('/api/')) return true;
  const base = getConfiguredServerUrl();
  if (base && url.startsWith(`${base}/api/`)) return true;
  return false;
}

function isPublicAuthRequest(url: string): boolean {
  return PUBLIC_AUTH_PATHS.some((path) => url.includes(path));
}

/// Attaches the JWT to LuminaVault API calls, then translates HTTP failure modes into
/// user-facing toasts while still letting the call site handle its own errors (we re-throw):
///   - 401 on authenticated routes (including /api/auth/2fa/* and /change-password) → boot to login
///   - 5xx → toast the server message if present, else a generic one
///   - status 0 → network unreachable / CORS / aborted; toast a hint
///   - 408 / 504 → request timed out
/// 4xx other than 401 (validation, conflicts, not-found) are left for the page
/// to render inline — those are part of the normal flow, not surprises.
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const toasts = inject(ToastService);
  const token = auth.token();
  const server = getConfiguredServerUrl();

  if (!isApiRequest(req.url)) return next(req);
  const authReq = req.clone({
    withCredentials: !isTauriEnvironment(),
    setHeaders: {
      ...localTransportHeaders(req.url),
      'X-Lumina-Client': isTauriEnvironment() ? 'desktop' : 'web',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  return next(authReq).pipe(
    tap(() => {
      if (server !== getConfiguredServerUrl())
        throw new Error('Server changed during the request.');
    }),
    catchError((err) => {
      if (server !== getConfiguredServerUrl())
        return throwError(() => new Error('Server changed during the request.'));
      if (err instanceof HttpErrorResponse) {
        if (err.status === 401 && !isPublicAuthRequest(req.url)) {
          return auth.refresh().pipe(
            catchError((refreshError) => {
              auth.logout(false);
              return throwError(() => refreshError);
            }),
            switchMap((response) =>
              server === getConfiguredServerUrl()
                ? next(authReq.clone({ setHeaders: { Authorization: `Bearer ${response.token}` } }))
                : throwError(() => new Error('Server changed during the request.')),
            ),
          );
        } else if (err.status === 0) {
          toasts.error('Cannot reach the server. Check that the backend is running.');
        } else if (err.status === 408 || err.status === 504) {
          toasts.warning('The request took too long. Try again or with smaller input.');
        } else if (err.status >= 500) {
          const detail = err.error?.detail ?? err.error?.error;
          toasts.error(detail ?? `Server error (${err.status}). Check the logs.`);
        }
      }
      return throwError(() => err);
    }),
  );
};
