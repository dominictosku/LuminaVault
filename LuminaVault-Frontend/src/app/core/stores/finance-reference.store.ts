import { Injectable, inject, signal } from '@angular/core';
import { Observable, finalize, of, shareReplay, tap } from 'rxjs';
import { AccountsApi } from '../data-access/accounts-api';
import { SettingsApi } from '../data-access/settings-api';
import { ExchangeRate, FinanceAccount, FinanceCategory, FinanceCategoryRule } from '../models';
import { ReferenceCacheBus } from './reference-cache-bus';

interface CachedSlice<T> {
  loaded: boolean;
  inFlight: Observable<T> | null;
}

/**
 * Shared signal store for read-mostly finance reference data (accounts, categories,
 * auto-categorization rules, exchange rates). Eliminates redundant HTTP fetches
 * across the 9+ finance pages and invalidates automatically on relevant writes.
 */
@Injectable({ providedIn: 'root' })
export class FinanceReferenceStore {
  private accountsApi = inject(AccountsApi);
  private settingsApi = inject(SettingsApi);
  private bus = inject(ReferenceCacheBus);

  readonly accounts = signal<FinanceAccount[]>([]);
  readonly allAccounts = signal<FinanceAccount[]>([]);
  readonly financeCategories = signal<FinanceCategory[]>([]);
  readonly financeCategoryRules = signal<FinanceCategoryRule[]>([]);
  readonly exchangeRates = signal<ExchangeRate[]>([]);

  private accountsState: CachedSlice<FinanceAccount[]> = { loaded: false, inFlight: null };
  private allAccountsState: CachedSlice<FinanceAccount[]> = { loaded: false, inFlight: null };
  private categoriesState: CachedSlice<FinanceCategory[]> = { loaded: false, inFlight: null };
  private rulesState: CachedSlice<FinanceCategoryRule[]> = { loaded: false, inFlight: null };
  private ratesState: CachedSlice<ExchangeRate[]> = { loaded: false, inFlight: null };

  constructor() {
    this.bus.invalidated$.subscribe((domain) => {
      if (domain === 'all') {
        this.clear();
      } else if (domain === 'accounts') {
        this.invalidateAccounts();
      } else if (domain === 'finance-categories') {
        this.invalidateFinanceCategories();
      } else if (domain === 'finance-rules') {
        this.invalidateFinanceCategoryRules();
      } else if (domain === 'exchange-rates') {
        this.invalidateExchangeRates();
      }
    });
  }

  loadAccounts(includeArchived = false, force = false): Observable<FinanceAccount[]> {
    const state = includeArchived ? this.allAccountsState : this.accountsState;
    const target = includeArchived ? this.allAccounts : this.accounts;
    if (!force && state.loaded) return of(target());
    if (!force && state.inFlight) return state.inFlight;

    const req$ = this.accountsApi.listFinanceAccounts(includeArchived).pipe(
      tap((rows) => {
        target.set(rows);
        state.loaded = true;
      }),
      finalize(() => {
        state.inFlight = null;
      }),
      shareReplay(1),
    );
    state.inFlight = req$;
    return req$;
  }

  loadFinanceCategories(force = false): Observable<FinanceCategory[]> {
    if (!force && this.categoriesState.loaded) return of(this.financeCategories());
    if (!force && this.categoriesState.inFlight) return this.categoriesState.inFlight;

    const req$ = this.settingsApi.listFinanceCategories().pipe(
      tap((rows) => {
        this.financeCategories.set(rows);
        this.categoriesState.loaded = true;
      }),
      finalize(() => {
        this.categoriesState.inFlight = null;
      }),
      shareReplay(1),
    );
    this.categoriesState.inFlight = req$;
    return req$;
  }

  loadFinanceCategoryRules(force = false): Observable<FinanceCategoryRule[]> {
    if (!force && this.rulesState.loaded) return of(this.financeCategoryRules());
    if (!force && this.rulesState.inFlight) return this.rulesState.inFlight;

    const req$ = this.settingsApi.listFinanceCategoryRules().pipe(
      tap((rows) => {
        this.financeCategoryRules.set(rows);
        this.rulesState.loaded = true;
      }),
      finalize(() => {
        this.rulesState.inFlight = null;
      }),
      shareReplay(1),
    );
    this.rulesState.inFlight = req$;
    return req$;
  }

  loadExchangeRates(force = false): Observable<ExchangeRate[]> {
    if (!force && this.ratesState.loaded) return of(this.exchangeRates());
    if (!force && this.ratesState.inFlight) return this.ratesState.inFlight;

    const req$ = this.settingsApi.listExchangeRates().pipe(
      tap((rows) => {
        this.exchangeRates.set(rows);
        this.ratesState.loaded = true;
      }),
      finalize(() => {
        this.ratesState.inFlight = null;
      }),
      shareReplay(1),
    );
    this.ratesState.inFlight = req$;
    return req$;
  }

  invalidateAccounts() {
    this.accountsState.loaded = false;
    this.accountsState.inFlight = null;
    this.allAccountsState.loaded = false;
    this.allAccountsState.inFlight = null;
  }

  invalidateFinanceCategories() {
    this.categoriesState.loaded = false;
    this.categoriesState.inFlight = null;
  }

  invalidateFinanceCategoryRules() {
    this.rulesState.loaded = false;
    this.rulesState.inFlight = null;
  }

  invalidateExchangeRates() {
    this.ratesState.loaded = false;
    this.ratesState.inFlight = null;
  }

  clear() {
    this.invalidateAccounts();
    this.invalidateFinanceCategories();
    this.invalidateFinanceCategoryRules();
    this.invalidateExchangeRates();
    this.accounts.set([]);
    this.allAccounts.set([]);
    this.financeCategories.set([]);
    this.financeCategoryRules.set([]);
    this.exchangeRates.set([]);
  }
}
