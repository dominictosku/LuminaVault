import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { tap } from 'rxjs';
import {
  AssetCategory,
  AssetCategoryInput,
  FinanceCategory,
  FinanceCategoryInput,
  FinanceCategoryRule,
  FinanceCategoryRuleInput,
  ExchangeRate,
  ExchangeRateInput,
} from '../models';
import { ReferenceCacheBus } from '../stores/reference-cache-bus';

@Injectable({ providedIn: 'root' })
export class SettingsApi {
  private http = inject(HttpClient);
  private cache = inject(ReferenceCacheBus);

  listAssetCategories() {
    return this.http.get<AssetCategory[]>('/api/settings/asset-categories');
  }

  createAssetCategory(input: AssetCategoryInput) {
    return this.http
      .post<AssetCategory>('/api/settings/asset-categories', input)
      .pipe(tap(() => this.cache.invalidate('asset-categories')));
  }

  updateAssetCategory(id: number, input: AssetCategoryInput) {
    return this.http
      .put<AssetCategory>(`/api/settings/asset-categories/${id}`, input)
      .pipe(tap(() => this.cache.invalidate('asset-categories')));
  }

  deleteAssetCategory(id: number) {
    return this.http
      .delete<void>(`/api/settings/asset-categories/${id}`)
      .pipe(tap(() => this.cache.invalidate('asset-categories')));
  }

  listFinanceCategories() {
    return this.http.get<FinanceCategory[]>('/api/settings/finance-categories');
  }

  createFinanceCategory(input: FinanceCategoryInput) {
    return this.http
      .post<FinanceCategory>('/api/settings/finance-categories', input)
      .pipe(tap(() => this.cache.invalidate('finance-categories')));
  }

  updateFinanceCategory(id: number, input: FinanceCategoryInput) {
    return this.http
      .put<FinanceCategory>(`/api/settings/finance-categories/${id}`, input)
      .pipe(tap(() => this.cache.invalidate('finance-categories', 'finance-rules')));
  }

  deleteFinanceCategory(id: number) {
    return this.http
      .delete<void>(`/api/settings/finance-categories/${id}`)
      .pipe(tap(() => this.cache.invalidate('finance-categories')));
  }

  listFinanceCategoryRules() {
    return this.http.get<FinanceCategoryRule[]>('/api/settings/finance-category-rules');
  }

  createFinanceCategoryRule(input: FinanceCategoryRuleInput) {
    return this.http
      .post<FinanceCategoryRule>('/api/settings/finance-category-rules', input)
      .pipe(tap(() => this.cache.invalidate('finance-rules', 'finance-categories')));
  }

  updateFinanceCategoryRule(id: number, input: FinanceCategoryRuleInput) {
    return this.http
      .put<FinanceCategoryRule>(`/api/settings/finance-category-rules/${id}`, input)
      .pipe(tap(() => this.cache.invalidate('finance-rules', 'finance-categories')));
  }

  deleteFinanceCategoryRule(id: number) {
    return this.http
      .delete<void>(`/api/settings/finance-category-rules/${id}`)
      .pipe(tap(() => this.cache.invalidate('finance-rules')));
  }

  listExchangeRates() {
    return this.http.get<ExchangeRate[]>('/api/settings/exchange-rates');
  }

  createExchangeRate(input: ExchangeRateInput) {
    return this.http
      .post<ExchangeRate>('/api/settings/exchange-rates', input)
      .pipe(tap(() => this.cache.invalidate('exchange-rates')));
  }

  updateExchangeRate(id: number, input: ExchangeRateInput) {
    return this.http
      .put<ExchangeRate>(`/api/settings/exchange-rates/${id}`, input)
      .pipe(tap(() => this.cache.invalidate('exchange-rates')));
  }

  deleteExchangeRate(id: number) {
    return this.http
      .delete<void>(`/api/settings/exchange-rates/${id}`)
      .pipe(tap(() => this.cache.invalidate('exchange-rates')));
  }
}
