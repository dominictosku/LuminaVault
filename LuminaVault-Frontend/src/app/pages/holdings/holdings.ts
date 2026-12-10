import { DatePipe, DecimalPipe, NgClass } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { HoldingsApi } from '../../core/data-access/holdings-api';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import { aggregateHoldingsByAccount, holdingsTotals } from '../../core/finance-math';
import {
  FinanceAccount,
  Holding,
  HoldingAnalytics,
  HoldingPriceInput,
  HoldingRefreshResult,
  PriceProviderStatus,
} from '../../core/models';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/toast/toast.service';
import { MoneyPipe } from '../../shared/money.pipe';

@Component({
  selector: 'app-holdings',
  imports: [FormsModule, MoneyPipe, DecimalPipe, DatePipe, NgClass],
  templateUrl: './holdings.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HoldingsComponent {
  private api = inject(HoldingsApi);
  private refStore = inject(FinanceReferenceStore);
  private confirmDialog = inject(ConfirmDialogService);
  private toast = inject(ToastService);

  holdings = signal<Holding[]>([]);
  analytics = signal<HoldingAnalytics | null>(null);
  accounts = signal<FinanceAccount[]>([]);
  providers = signal<PriceProviderStatus[]>([]);
  loading = signal(true);
  saving = signal<number | null>(null);
  refreshing = signal(false);
  error = signal<string | null>(null);
  accountFilter = signal<number | null>(null);
  editingId = signal<number | null>(null);
  lastRefresh = signal<HoldingRefreshResult | null>(null);
  priceInput = '';
  nameInput = '';
  providerIdInput = '';
  notesInput = '';

  filteredHoldings = computed(() => {
    const accountId = this.accountFilter();
    const list = this.holdings();
    return accountId == null ? list : list.filter((h) => h.accountId === accountId);
  });

  groups = computed(() => aggregateHoldingsByAccount(this.filteredHoldings()));

  totals = computed(() => holdingsTotals(this.groups()));

  constructor() {
    this.fetch();
  }

  fetch() {
    this.loading.set(true);
    forkJoin({
      holdings: this.api.listHoldings(),
      analytics: this.api.holdingAnalytics(),
      accounts: this.refStore.loadAccounts(),
      providers: this.api.listPriceProviders(),
    }).subscribe({
      next: (r) => {
        this.holdings.set(r.holdings);
        this.analytics.set(r.analytics);
        this.accounts.set(
          r.accounts.filter(
            (a) =>
              a.type === 'Investment' ||
              a.type === 'Crypto' ||
              r.holdings.some((h) => h.accountId === a.id),
          ),
        );
        this.providers.set(r.providers);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  startEdit(holding: Holding) {
    this.editingId.set(holding.id);
    this.priceInput = holding.lastPrice != null ? String(holding.lastPrice) : '';
    this.nameInput = holding.name ?? '';
    this.providerIdInput = holding.providerId ?? '';
    this.notesInput = holding.notes ?? '';
    this.error.set(null);
  }

  cancelEdit() {
    this.editingId.set(null);
    this.priceInput = '';
    this.nameInput = '';
    this.providerIdInput = '';
    this.notesInput = '';
  }

  savePrice(holding: Holding) {
    const trimmed = this.priceInput.trim();
    const input: HoldingPriceInput = {
      lastPrice: trimmed === '' ? null : Number(trimmed),
      name: this.nameInput.trim() || null,
      providerId: this.providerIdInput.trim() || null,
      notes: this.notesInput.trim() || null,
    };
    if (input.lastPrice != null && (Number.isNaN(input.lastPrice) || input.lastPrice < 0)) {
      this.error.set('Enter a valid price.');
      return;
    }
    this.saving.set(holding.id);
    this.api.updateHolding(holding.id, input).subscribe({
      next: (updated) => {
        this.saving.set(null);
        this.holdings.update((list) => list.map((h) => (h.id === updated.id ? updated : h)));
        this.refreshAnalytics();
        this.cancelEdit();
        this.toast.success('Holding updated.');
      },
      error: (e) => {
        this.saving.set(null);
        this.error.set(e?.error?.error ?? 'Could not update price.');
      },
    });
  }

  refreshPrices() {
    this.refreshing.set(true);
    this.error.set(null);
    const accountId = this.accountFilter() ?? undefined;
    this.api.refreshHoldingPrices(accountId).subscribe({
      next: (result) => {
        this.lastRefresh.set(result);
        this.refreshing.set(false);
        const updated = result.updated ?? 0;
        this.toast.success(
          updated === 0
            ? 'Prices already up to date.'
            : `Refreshed ${updated} price${updated === 1 ? '' : 's'}.`,
        );
        forkJoin({
          holdings: this.api.listHoldings(),
          analytics: this.api.holdingAnalytics(),
        }).subscribe((r) => {
          this.holdings.set(r.holdings);
          this.analytics.set(r.analytics);
        });
      },
      error: (e) => {
        this.refreshing.set(false);
        this.error.set(e?.error?.error ?? 'Could not refresh prices.');
      },
    });
  }

  dismissRefreshResult() {
    this.lastRefresh.set(null);
  }

  async remove(holding: Holding) {
    const confirmed = await this.confirmDialog.confirm({
      title: `Delete ${holding.symbol}?`,
      message:
        'This removes the holding row. If trade transactions still exist, it will be re-created on the next recompute.',
      confirmText: 'Delete',
    });
    if (!confirmed) return;
    this.api.deleteHolding(holding.id).subscribe({
      next: () => {
        this.toast.success('Holding removed.');
        this.holdings.update((list) => list.filter((h) => h.id !== holding.id));
        this.refreshAnalytics();
        if (this.editingId() === holding.id) this.cancelEdit();
      },
      error: (e) => this.toast.error(e?.error?.error ?? 'Could not remove holding.'),
    });
  }

  recompute() {
    this.loading.set(true);
    this.api.recomputeHoldings().subscribe({
      next: () => {
        this.toast.success('Holdings recomputed from trades.');
        this.fetch();
      },
      error: () => this.loading.set(false),
    });
  }

  toneClass(value: number | null | undefined): Record<string, boolean> {
    return {
      'text-emerald-300': value != null && value > 0,
      'text-red-300': value != null && value < 0,
      'text-slate-400': value == null || value === 0,
    };
  }

  private refreshAnalytics() {
    this.api.holdingAnalytics().subscribe({
      next: (analytics) => this.analytics.set(analytics),
      error: () => {},
    });
  }
}
