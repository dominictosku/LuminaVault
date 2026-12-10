import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { tap } from 'rxjs';
import {
  MonthlyAccountSummary,
  MonthlyAccountSummaryInput,
  MonthlyReconciliationInput,
} from '../models';
import { ReferenceCacheBus } from '../stores/reference-cache-bus';

@Injectable({ providedIn: 'root' })
export class MonthlySummariesApi {
  private http = inject(HttpClient);
  private cache = inject(ReferenceCacheBus);

  listMonthlySummaries(opts: { accountId?: number; from?: string; to?: string } = {}) {
    let params = new HttpParams();
    if (opts.accountId) params = params.set('accountId', opts.accountId);
    if (opts.from) params = params.set('from', opts.from);
    if (opts.to) params = params.set('to', opts.to);
    return this.http.get<MonthlyAccountSummary[]>('/api/finance/monthly-summaries', {
      params,
    });
  }

  createMonthlySummary(input: MonthlyAccountSummaryInput) {
    return this.http.post<MonthlyAccountSummary>(
      '/api/finance/monthly-summaries',
      input,
    ).pipe(tap(() => this.cache.invalidate('accounts')));
  }

  updateMonthlySummary(id: number, input: MonthlyAccountSummaryInput) {
    return this.http.put<MonthlyAccountSummary>(
      `/api/finance/monthly-summaries/${id}`,
      input,
    ).pipe(tap(() => this.cache.invalidate('accounts')));
  }

  deleteMonthlySummary(id: number) {
    return this.http.delete<void>(`/api/finance/monthly-summaries/${id}`)
      .pipe(tap(() => this.cache.invalidate('accounts')));
  }

  reconcileMonthlySummary(id: number, input: MonthlyReconciliationInput) {
    return this.http.post<MonthlyAccountSummary>(
      `/api/finance/monthly-summaries/${id}/reconcile`,
      input,
    ).pipe(tap(() => this.cache.invalidate('accounts')));
  }
}
