import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { tap } from 'rxjs';
import { FinanceAccount, FinanceAccountInput } from '../models';
import { ReferenceCacheBus } from '../stores/reference-cache-bus';

@Injectable({ providedIn: 'root' })
export class AccountsApi {
  private http = inject(HttpClient);
  private cache = inject(ReferenceCacheBus);

  listFinanceAccounts(includeArchived = false) {
    return this.http.get<FinanceAccount[]>('/api/finance/accounts', {
      params: includeArchived ? new HttpParams().set('includeArchived', true) : undefined,
    });
  }

  createFinanceAccount(input: FinanceAccountInput) {
    return this.http
      .post<FinanceAccount>('/api/finance/accounts', input)
      .pipe(tap(() => this.cache.invalidate('accounts')));
  }

  updateFinanceAccount(id: number, input: FinanceAccountInput) {
    return this.http
      .put<FinanceAccount>(`/api/finance/accounts/${id}`, input)
      .pipe(tap(() => this.cache.invalidate('accounts')));
  }

  deleteFinanceAccount(id: number) {
    return this.http
      .delete<void>(`/api/finance/accounts/${id}`)
      .pipe(tap(() => this.cache.invalidate('accounts')));
  }
}
