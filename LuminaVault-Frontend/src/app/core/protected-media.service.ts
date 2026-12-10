import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, of, shareReplay, tap } from 'rxjs';
import { ToastService } from '../shared/toast/toast.service';

const MAX_CACHED_BLOBS = 80;

@Injectable({ providedIn: 'root' })
export class ProtectedMediaService {
  private http = inject(HttpClient);
  private toast = inject(ToastService);

  // Bounded LRU cache of fetched blobs so repeated hovers (e.g. in the 3D planner)
  // don't re-download the same protected photo over HTTP on every pointer move.
  private blobCache = new Map<string, Blob>();
  private inFlight = new Map<string, Observable<Blob>>();

  private fetchBlob(url: string): Observable<Blob> {
    const cached = this.blobCache.get(url);
    if (cached) {
      // Refresh LRU position.
      this.blobCache.delete(url);
      this.blobCache.set(url, cached);
      return of(cached);
    }
    let pending = this.inFlight.get(url);
    if (!pending) {
      pending = this.http.get(url, { responseType: 'blob' }).pipe(
        tap({
          next: (blob) => {
            this.inFlight.delete(url);
            if (this.blobCache.size >= MAX_CACHED_BLOBS) {
              const oldestKey = this.blobCache.keys().next().value;
              if (oldestKey !== undefined) this.blobCache.delete(oldestKey);
            }
            this.blobCache.set(url, blob);
          },
          error: () => {
            this.inFlight.delete(url);
          },
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      this.inFlight.set(url, pending);
    }
    return pending;
  }

  /** Creates a fresh object URL for the caller to manage and revoke on cleanup. */
  objectUrl(url: string): Observable<string> {
    return this.fetchBlob(url).pipe(map((blob) => URL.createObjectURL(blob)));
  }

  /** Clears cached blobs (e.g. on logout). */
  clearCache() {
    this.blobCache.clear();
    this.inFlight.clear();
  }

  /**
   * Opens a protected media URL in a new tab. Avoids passing `noopener` to the initial
   * blank `window.open` (which per HTML spec forces `popup` to be `null` and triggers
   * async popup blocking), then clears `popup.opener` immediately before navigating.
   */
  open(url: string) {
    const popup = window.open('', '_blank');
    if (popup) {
      try {
        popup.opener = null;
      } catch {
        // Ignore if cross-origin restricted
      }
    }
    this.fetchBlob(url).subscribe({
      next: (blob) => {
        const objectUrl = URL.createObjectURL(blob);
        if (popup && !popup.closed) {
          popup.location.href = objectUrl;
        } else {
          // Fallback to programmatic anchor click when popups are blocked (e.g. WebViews).
          const a = document.createElement('a');
          a.href = objectUrl;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.click();
        }
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      },
      error: () => {
        popup?.close();
        this.toast.error('Could not open document.');
      },
    });
  }
}
