import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize, throwError } from 'rxjs';
import { DesktopService } from './desktop.service';
import { getConfiguredServerUrl, isTauriEnvironment } from './api-base';

/** Prevent updates from interrupting an upload/import or accepting new writes during installation. */
export const desktopActivityInterceptor: HttpInterceptorFn = (request, next) => {
  if (
    !isTauriEnvironment() ||
    !request.url.startsWith(`${getConfiguredServerUrl()}/api/`) ||
    ['GET', 'HEAD', 'OPTIONS'].includes(request.method)
  )
    return next(request);
  const desktop = inject(DesktopService);
  if (desktop.installing())
    return throwError(() => new Error('An update is in progress. Try again after restarting.'));
  desktop.activeWrites.update((n) => n + 1);
  return next(request).pipe(finalize(() => desktop.activeWrites.update((n) => n - 1)));
};
