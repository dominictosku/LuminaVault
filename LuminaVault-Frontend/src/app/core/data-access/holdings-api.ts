import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  Holding,
  HoldingAnalytics,
  HoldingPriceInput,
  HoldingRefreshResult,
  PriceProviderStatus,
} from '../models';

@Injectable({ providedIn: 'root' })
export class HoldingsApi {
  private http = inject(HttpClient);

  listHoldings(accountId?: number) {
    const params = accountId ? new HttpParams().set('accountId', accountId) : undefined;
    return this.http.get<Holding[]>('/api/finance/holdings', { params });
  }

  holdingAnalytics(accountId?: number) {
    const params = accountId ? new HttpParams().set('accountId', accountId) : undefined;
    return this.http.get<HoldingAnalytics>('/api/finance/holdings/analytics', { params });
  }

  updateHolding(id: number, input: HoldingPriceInput) {
    return this.http.put<Holding>(`/api/finance/holdings/${id}`, input);
  }

  deleteHolding(id: number) {
    return this.http.delete<void>(`/api/finance/holdings/${id}`);
  }

  recomputeHoldings() {
    return this.http.post<void>('/api/finance/holdings/recompute', {});
  }

  refreshHoldingPrices(accountId?: number) {
    const params = accountId ? new HttpParams().set('accountId', accountId) : undefined;
    return this.http.post<HoldingRefreshResult>(
      '/api/finance/holdings/refresh-prices',
      {},
      { params },
    );
  }

  listPriceProviders() {
    return this.http.get<PriceProviderStatus[]>('/api/finance/price-providers');
  }
}
