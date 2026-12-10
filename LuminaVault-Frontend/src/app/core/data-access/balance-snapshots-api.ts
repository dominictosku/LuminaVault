import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { tap } from 'rxjs';
import { AccountBalanceSnapshot, AccountBalanceSnapshotInput } from '../models';
import { ReferenceCacheBus } from '../stores/reference-cache-bus';

@Injectable({ providedIn: 'root' })
export class BalanceSnapshotsApi {
  private http = inject(HttpClient);
  private cache = inject(ReferenceCacheBus);

  listBalanceSnapshots(accountId?: number) {
    const params = accountId ? new HttpParams().set('accountId', accountId) : undefined;
    return this.http.get<AccountBalanceSnapshot[]>('/api/finance/balance-snapshots', { params });
  }

  createBalanceSnapshot(input: AccountBalanceSnapshotInput) {
    return this.http
      .post<AccountBalanceSnapshot>('/api/finance/balance-snapshots', input)
      .pipe(tap(() => this.cache.invalidate('accounts')));
  }

  deleteBalanceSnapshot(id: number) {
    return this.http
      .delete<void>(`/api/finance/balance-snapshots/${id}`)
      .pipe(tap(() => this.cache.invalidate('accounts')));
  }
}
