import { ApplicationConfig, ErrorHandler, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';

import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { baseUrlInterceptor } from './core/base-url.interceptor';
import { GlobalErrorHandler } from './core/global-error-handler';
import { ReceiptOcr, TesseractReceiptOcr } from './core/receipt-ocr.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([baseUrlInterceptor, authInterceptor])),
    { provide: ErrorHandler, useClass: GlobalErrorHandler },
    // Local tesseract.js OCR; swap to a cloud adapter here if needed.
    { provide: ReceiptOcr, useClass: TesseractReceiptOcr },
  ],
};
