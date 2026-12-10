import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { CashFlowForecast } from '../models';

@Injectable({ providedIn: 'root' })
export class ForecastApi {
  private http = inject(HttpClient);

  cashFlowForecast(opts: { days?: number; accountId?: number } = {}) {
    let params = new HttpParams();
    if (opts.days != null) params = params.set('days', opts.days);
    if (opts.accountId != null) params = params.set('accountId', opts.accountId);
    return this.http.get<CashFlowForecast>('/api/finance/forecast', { params });
  }
}
