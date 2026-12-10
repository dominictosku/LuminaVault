import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

export type CacheDomain =
  | 'all'
  | 'accounts'
  | 'finance-categories'
  | 'finance-rules'
  | 'exchange-rates'
  | 'asset-categories'
  | 'inventory-tree';

/**
 * Lightweight invalidation bus decoupling data-access write APIs from
 * signal reference stores without introducing circular DI dependencies.
 */
@Injectable({ providedIn: 'root' })
export class ReferenceCacheBus {
  private readonly _invalidated = new Subject<CacheDomain>();
  readonly invalidated$ = this._invalidated.asObservable();

  invalidate(...domains: CacheDomain[]) {
    for (const domain of domains) {
      this._invalidated.next(domain);
    }
  }
}
