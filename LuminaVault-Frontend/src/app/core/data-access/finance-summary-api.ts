import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { FinanceStatistics, FinanceSummary } from '../models';

@Injectable({ providedIn: 'root' })
export class FinanceSummaryApi {
  private http = inject(HttpClient);

  financeSummary() {
    return this.http.get<FinanceSummary>('/api/finance/summary');
  }

  financeStatistics() {
    return this.http.get<FinanceStatistics>('/api/finance/statistics');
  }
}
