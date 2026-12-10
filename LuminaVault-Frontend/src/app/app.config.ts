import { versionInterceptor } from './core/version.interceptor';
import { provideServiceWorker } from '@angular/service-worker';
import { isTauriEnvironment } from './core/api-base';
import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  isDevMode,
  provideAppInitializer,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';

import { AuthService } from './core/auth.service';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { baseUrlInterceptor } from './core/base-url.interceptor';
import { GlobalErrorHandler } from './core/global-error-handler';
import { ReceiptOcr, TesseractReceiptOcr } from './core/receipt-ocr.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode() && !isTauriEnvironment(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    provideAppInitializer(() => inject(AuthService).restore()),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([baseUrlInterceptor, authInterceptor, versionInterceptor])),
    { provide: ErrorHandler, useClass: GlobalErrorHandler },
    // Local tesseract.js OCR; swap to a cloud adapter here if needed.
    { provide: ReceiptOcr, useClass: TesseractReceiptOcr },
  ],
};
