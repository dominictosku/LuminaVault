import { isTauriEnvironment } from './api-base';
import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { extractHttpError } from './format';

/**
 * Triggers a browser download for a Blob and defers object-URL revocation so
 * Safari/WebKit and Tauri WebViews never abort the download mid-flight.
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  if (isTauriEnvironment()) {
    void import('@tauri-apps/api/core')
      .then(async ({ invoke }) => {
        await invoke('save_export', {
          fileName,
          bytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
        });
      })
      .catch(() => window.alert('Could not save the export. Check the destination and try again.'));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Parses Content-Disposition filename (RFC 5987 + legacy quoted/bare) with fallback. */
export function fileNameFromContentDisposition(
  contentDisposition: string | null,
  fallback: string,
): string {
  if (!contentDisposition) return fallback;

  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(contentDisposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }

  return (
    /filename="([^"]+)"/i.exec(contentDisposition)?.[1] ??
    /filename=([^;]+)/i.exec(contentDisposition)?.[1]?.trim() ??
    fallback
  );
}

/** Downloads an HttpResponse<Blob> using its Content-Disposition filename or fallback. */
export function downloadHttpBlobResponse(
  response: HttpResponse<Blob>,
  fallbackFileName: string,
): string | null {
  const blob = response.body;
  if (!blob) return null;
  const fileName = fileNameFromContentDisposition(
    response.headers.get('content-disposition'),
    fallbackFileName,
  );
  downloadBlob(blob, fileName);
  return fileName;
}

/**
 * Unwraps error envelopes when `HttpClient` was called with `responseType: 'blob'`,
 * where Angular leaves JSON error bodies as a `Blob` instead of parsing them.
 */
export async function extractBlobHttpError(err: unknown, fallback: string): Promise<string> {
  if (err instanceof HttpErrorResponse && err.error instanceof Blob) {
    try {
      const text = await err.error.text();
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        return parsed.error;
      }
    } catch {
      // Not JSON — fall back below.
    }
  }
  return extractHttpError(err, fallback);
}
