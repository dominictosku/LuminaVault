import { ScrollingModule } from '@angular/cdk/scrolling';
import { typedForm } from '../../shared/crud-form/typed-form';
import { DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule, ReactiveFormsModule, FormControl } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { EMPTY, Subject, catchError, debounceTime, forkJoin, switchMap } from 'rxjs';
import { TransactionsApi } from '../../core/data-access/transactions-api';
import { extractHttpError } from '../../core/format';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import {
  CASH_TRANSACTION_KINDS,
  FINANCE_TRANSACTION_KINDS,
  FINANCE_TRANSACTION_STATUSES,
  FinanceAccount,
  FinanceCategory,
  FinanceTransaction,
  FinanceTransactionInput,
  FinanceTransactionKind,
  FinanceTransactionStatus,
  TRADE_TRANSACTION_KINDS,
  isInvestmentAccount,
  supportsSplits,
} from '../../core/models';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/toast/toast.service';
import { tradeAmount } from '../../core/finance-math';
import { parseReceipt } from '../../core/receipt-ocr';
import { ReceiptOcr } from '../../core/receipt-ocr.service';
import { FilterPreset } from '../../shared/filters/filter-presets.service';
import { FilterStateController } from '../../shared/filters/filter-state.controller';
import { isSplitBalanced, remainingToAllocate, sumSplits } from './split-math';
import { monthToRange } from './month-range';
import { MoneyPipe } from '../../shared/money.pipe';
import { TransactionBulkBarComponent } from './transaction-bulk-bar';
import { EditableSplit, TransactionSplitEditorComponent } from './transaction-split-editor';

type TransactionFilters = {
  q: string;
  account: number | null;
  kind: FinanceTransactionKind | null;
  month: string;
};

const DEFAULT_FILTERS: TransactionFilters = { q: '', account: null, kind: null, month: '' };

@Component({
  selector: 'app-transactions',
  imports: [
    FormsModule,
    ScrollingModule,
    ReactiveFormsModule,
    MoneyPipe,
    DatePipe,
    DecimalPipe,
    TransactionBulkBarComponent,
    TransactionSplitEditorComponent,
  ],
  templateUrl: './transactions.html',
  providers: [FilterStateController],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionsComponent {
  private api = inject(TransactionsApi);
  private refStore = inject(FinanceReferenceStore);
  private confirmDialog = inject(ConfirmDialogService);
  private toast = inject(ToastService);
  private ocr = inject(ReceiptOcr);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  protected filters = inject<FilterStateController<TransactionFilters>>(FilterStateController);

  readonly form = typedForm(this.defaultModel());
  rowHeight = signal(72);
  transactionId = (_index: number, transaction: FinanceTransaction) => transaction.id;
  accounts = signal<FinanceAccount[]>([]);
  financeCategories = signal<FinanceCategory[]>([]);
  transactions = signal<FinanceTransaction[]>([]);
  loading = signal(true);
  saving = signal(false);
  error = signal<string | null>(null);
  editingId = signal<number | null>(null);
  /// Base64 cursor for the next page of older transactions, or null when the
  /// server has nothing more to send for the current filters.
  nextCursor = signal<string | null>(null);
  loadingMore = signal(false);

  query = '';
  accountFilter: number | null = null;
  kindFilter: FinanceTransactionKind | null = null;
  monthFilter = signal('');
  readonly dateValueControl = new FormControl(new Date().toISOString().substring(0, 10), {
    nonNullable: true,
  });
  get dateValue() {
    return this.dateValueControl.value;
  }
  set dateValue(value: string) {
    this.dateValueControl.setValue(value);
  }
  readonly tagsRawControl = new FormControl('', { nonNullable: true });
  get tagsRaw() {
    return this.tagsRawControl.value;
  }
  set tagsRaw(value: string) {
    this.tagsRawControl.setValue(value);
  }
  private searchTrigger = new Subject<void>();
  private fetchTrigger = new Subject<void>();
  private nextSplitUid = 1;
  presetName = '';

  // Signal-backed form fields consumed by computed() signals so zoneless CD updates immediately.
  formAccountId = toSignal(this.form.controls.accountId.valueChanges, {
    initialValue: this.form.controls.accountId.value,
  });
  formKind = toSignal(this.form.controls.kind.valueChanges, {
    initialValue: this.form.controls.kind.value,
  });
  formAmount = toSignal(this.form.controls.amount.valueChanges, {
    initialValue: this.form.controls.amount.value,
  });
  formCategory = toSignal(this.form.controls.category.valueChanges, {
    initialValue: this.form.controls.category.value,
  });

  /// IDs of rows the user has checkboxed for a bulk operation. Reset when filters
  /// change (via fetch()) so a stale selection from a hidden row can't be acted on.
  selectedIds = signal<Set<number>>(new Set());
  bulkApplying = signal(false);

  /// OCR state for the "Scan receipt" button. `ocrProgress` is the Tesseract.js
  /// recognition fraction (0–1); the model + WASM (~3 MB) loads on first use.
  ocrRunning = signal(false);
  ocrProgress = signal(0);

  kinds = FINANCE_TRANSACTION_KINDS;
  statuses = FINANCE_TRANSACTION_STATUSES;
  categories = computed(() => {
    return Array.from(
      new Set(
        [
          ...this.financeCategories().map((c) => c.name),
          ...this.transactions()
            .map((t) => t.category)
            .filter(Boolean),
          this.formCategory(),
        ].filter(Boolean) as string[],
      ),
    ).sort();
  });

  accountCurrencyMap = computed(() => new Map(this.accounts().map((a) => [a.id, a.currency])));

  selectedAccount = computed(
    () => this.accounts().find((a) => a.id === this.formAccountId()) ?? null,
  );

  formCurrency = computed(() => this.selectedAccount()?.currency ?? 'CHF');

  availableKinds = computed<FinanceTransactionKind[]>(() => {
    const account = this.selectedAccount();
    return isInvestmentAccount(account?.type)
      ? [...CASH_TRANSACTION_KINDS, ...TRADE_TRANSACTION_KINDS]
      : CASH_TRANSACTION_KINDS;
  });

  isTradeKind(kind: FinanceTransactionKind): boolean {
    return TRADE_TRANSACTION_KINDS.includes(kind);
  }

  needsTradeDetails(kind: FinanceTransactionKind): boolean {
    return kind === 'Buy' || kind === 'Sell';
  }

  // Splits live in their own signal and are updated immutably so totals/balance always recompute.
  splits = signal<EditableSplit[]>([]);
  canSplit = computed(() => supportsSplits(this.formKind()));
  splitsTotal = computed(() => sumSplits(this.splits()));
  splitsRemaining = computed(() => remainingToAllocate(this.formAmount(), this.splits()));
  splitsBalanced = computed(() => isSplitBalanced(this.splitsRemaining()));

  filteredTransactions = computed(() => {
    const month = this.monthFilter();
    if (!month) return this.transactions();
    return this.transactions().filter((t) => t.occurredOn.substring(0, 7) === month);
  });

  get model(): FinanceTransactionInput {
    return this.form.getRawValue();
  }
  set model(value: FinanceTransactionInput) {
    this.form.reset(value);
  }

  constructor() {
    effect(() => {
      const category = this.form.controls.category;
      if (this.splits().length) category.disable({ emitEvent: false });
      else category.enable({ emitEvent: false });
    });
    const media = window.matchMedia?.('(min-width: 768px)');
    if (media) {
      const resize = () => this.rowHeight.set(media.matches ? 72 : 144);
      resize();
      media.addEventListener('change', resize);
      inject(DestroyRef).onDestroy(() => media.removeEventListener('change', resize));
    }
    this.form.controls.accountId.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      if (!this.availableKinds().includes(this.form.controls.kind.value))
        this.onKindChange('Expense');
    });
    this.form.controls.kind.valueChanges.pipe(takeUntilDestroyed()).subscribe((kind) => {
      if (!this.isTradeKind(kind))
        this.form.patchValue({ symbol: '', quantity: null, pricePerUnit: null });
      if (!supportsSplits(kind)) this.splits.set([]);
    });
    this.form.controls.quantity.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.recomputeAmountFromTrade());
    this.form.controls.pricePerUnit.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.recomputeAmountFromTrade());

    this.filters.configure({
      storageKey: 'transactions',
      defaults: DEFAULT_FILTERS,
      read: () => this.currentFilters(),
      write: (values) => this.applyFilters(values),
      onChange: () => this.fetch(),
    });

    this.fetchTrigger
      .pipe(
        switchMap(() => {
          this.loading.set(true);
          this.syncFiltersToUrl();
          this.clearSelection();
          return this.api
            .listFinanceTransactions({
              q: this.query.trim() || undefined,
              accountId: this.accountFilter || undefined,
              kind: this.kindFilter || undefined,
              ...this.monthRange(),
            })
            .pipe(
              catchError(() => {
                this.loading.set(false);
                return EMPTY;
              }),
            );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((page) => {
        this.transactions.set(page.items);
        this.nextCursor.set(page.nextCursor);
        this.loading.set(false);
      });

    this.searchTrigger.pipe(debounceTime(250), takeUntilDestroyed()).subscribe(() => this.fetch());

    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      if (params.get('action') === 'new') this.newTransaction();
      const query = params.get('q') ?? '';
      if (query !== this.query) {
        this.query = query;
        this.fetch();
      }
    });
    const params = this.route.snapshot.queryParamMap;
    this.query = params.get('q') ?? '';
    this.accountFilter = params.has('account') ? Number(params.get('account')) : null;
    this.kindFilter = (params.get('kind') as FinanceTransactionKind | null) || null;
    this.monthFilter.set(params.get('month') ?? '');
    forkJoin({
      accounts: this.refStore.loadAccounts(),
      transactions: this.api.listFinanceTransactions({
        q: this.query.trim() || undefined,
        accountId: this.accountFilter || undefined,
        kind: this.kindFilter || undefined,
        ...this.monthRange(),
      }),
      financeCategories: this.refStore.loadFinanceCategories(),
    }).subscribe({
      next: (r) => {
        this.accounts.set(r.accounts);
        this.transactions.set(r.transactions.items);
        this.nextCursor.set(r.transactions.nextCursor);
        this.financeCategories.set(r.financeCategories);
        this.loading.set(false);
        if (r.accounts[0]) {
          this.form.controls.accountId.setValue(r.accounts[0].id);
        }
        if (r.financeCategories[0]) {
          this.form.controls.category.setValue(r.financeCategories[0].name);
        }
      },
      error: () => this.loading.set(false),
    });
  }

  fetch() {
    this.fetchTrigger.next();
  }

  /// Loads the next page using the cursor returned with the previous page. Filter
  /// changes reset `nextCursor` to null via `fetch()`, so this only fires while the
  /// user is scrolling backward through the currently filtered window.
  loadMore() {
    const cursor = this.nextCursor();
    if (!cursor || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.api
      .listFinanceTransactions({
        q: this.query.trim() || undefined,
        accountId: this.accountFilter || undefined,
        kind: this.kindFilter || undefined,
        ...this.monthRange(),
        cursor,
      })
      .subscribe({
        next: (page) => {
          this.transactions.update((existing) => [...existing, ...page.items]);
          this.nextCursor.set(page.nextCursor);
          this.loadingMore.set(false);
        },
        error: () => this.loadingMore.set(false),
      });
  }

  debouncedFetch() {
    this.searchTrigger.next();
  }

  setMonthFilter(value: string) {
    this.monthFilter.set(value);
    this.fetch();
  }

  currentFilters(): TransactionFilters {
    return {
      q: this.query,
      account: this.accountFilter,
      kind: this.kindFilter,
      month: this.monthFilter(),
    };
  }

  private applyFilters(values: TransactionFilters) {
    this.query = values.q;
    this.accountFilter = values.account;
    this.kindFilter = values.kind;
    this.monthFilter.set(values.month);
  }

  // Template-facing wrappers around the shared controller — keep the existing
  // template API while implementations live in FilterStateController.
  filterPresets = this.filters.presets;
  hasActiveFilters() {
    return this.filters.hasActive();
  }
  clearFilters() {
    this.filters.clearAll();
  }
  clearFilter(name: keyof TransactionFilters) {
    this.filters.clearOne(name);
  }
  saveFilterPreset() {
    this.filters.savePreset(this.presetName);
    this.presetName = '';
  }
  applyFilterPreset(preset?: FilterPreset<TransactionFilters>) {
    this.filters.applyPreset(preset);
  }

  private syncFiltersToUrl() {
    const f = this.currentFilters();
    this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        q: f.q || null,
        account: f.account,
        kind: f.kind,
        month: f.month || null,
      },
      queryParamsHandling: 'merge',
    });
  }

  newTransaction() {
    this.reset();
  }

  editTransaction(transaction: FinanceTransaction) {
    this.editingId.set(transaction.id);
    this.error.set(null);
    this.dateValue = transaction.occurredOn.substring(0, 10);
    this.tagsRaw = transaction.tags.join(', ');
    this.form.controls.accountId.setValue(transaction.accountId);
    this.form.controls.kind.setValue(transaction.kind);
    this.form.controls.amount.setValue(transaction.amount);
    this.form.controls.category.setValue(transaction.category);
    this.model = {
      version: transaction.version,
      accountId: transaction.accountId,
      transferAccountId: transaction.transferAccountId ?? null,
      kind: transaction.kind,
      status: transaction.status,
      occurredOn: transaction.occurredOn,
      payee: transaction.payee,
      category: transaction.category,
      amount: transaction.amount,
      description: transaction.description ?? '',
      notes: transaction.notes ?? '',
      tags: transaction.tags,
      symbol: transaction.symbol ?? '',
      quantity: transaction.quantity ?? null,
      pricePerUnit: transaction.pricePerUnit ?? null,
    };
    this.splits.set(
      transaction.splits.map((s) => ({
        uid: this.nextSplitUid++,
        category: s.category,
        amount: s.amount,
        notes: s.notes ?? null,
      })),
    );
  }

  addSplit() {
    const defaultCategory = this.financeCategories()[0]?.name ?? 'General';
    // Seed amount with the unallocated remainder so adding rows in order trivially balances.
    const remainder = Math.max(0, this.splitsRemaining());
    this.splits.update((list) => [
      ...list,
      {
        uid: this.nextSplitUid++,
        category: defaultCategory,
        amount: Number(remainder.toFixed(2)),
        notes: null,
      },
    ]);
  }

  updateSplitCategory(index: number, category: string) {
    this.splits.update((list) => list.map((s, i) => (i === index ? { ...s, category } : s)));
  }

  updateSplitAmount(index: number, amount: number | string) {
    const numeric = Number(amount);
    const value = Number.isFinite(numeric) ? numeric : 0;
    this.splits.update((list) => list.map((s, i) => (i === index ? { ...s, amount: value } : s)));
  }

  removeSplit(index: number) {
    this.splits.update((list) => list.filter((_, i) => i !== index));
  }

  clearSplits() {
    this.splits.set([]);
  }

  autoBalanceLastSplit() {
    const list = this.splits();
    if (list.length === 0) return;
    const remainder = this.splitsRemaining();
    const lastIndex = list.length - 1;
    const next = [...list];
    next[lastIndex] = {
      ...next[lastIndex],
      amount: Number((Number(next[lastIndex].amount || 0) + remainder).toFixed(2)),
    };
    this.splits.set(next);
  }

  onAccountChange(accountId: number) {
    this.form.controls.accountId.setValue(accountId);
    if (!this.availableKinds().includes(this.formKind())) {
      this.onKindChange('Expense');
    }
  }

  onKindChange(kind: FinanceTransactionKind) {
    this.form.controls.kind.setValue(kind);
    if (!this.isTradeKind(kind)) {
      this.form.controls.symbol.setValue('');
      this.form.controls.quantity.setValue(null);
      this.form.controls.pricePerUnit.setValue(null);
    }
    if (!supportsSplits(kind)) {
      this.splits.set([]);
    }
  }

  onAmountChange(amount: number | string) {
    const numeric = Number(amount);
    const value = Number.isFinite(numeric) ? numeric : 0;
    this.form.controls.amount.setValue(value);
  }

  onCategoryChange(category: string) {
    this.form.controls.category.setValue(category);
  }

  recomputeAmountFromTrade() {
    if (!this.needsTradeDetails(this.formKind())) return;
    const computed = tradeAmount(this.model.quantity, this.model.pricePerUnit);
    if (computed > 0) this.onAmountChange(computed);
  }

  save() {
    const accountId = this.formAccountId();
    const kind = this.formKind();
    const amount = Number(this.formAmount()) || 0;
    if (!accountId) {
      this.error.set('Choose an account.');
      return;
    }
    if (!this.model.payee.trim()) {
      this.error.set('Payee is required.');
      return;
    }
    const splits = this.canSplit() && this.splits().length > 0 ? this.splits() : [];
    if (splits.length > 0 && !this.splitsBalanced()) {
      this.error.set(
        `Splits must sum to ${amount.toFixed(2)} (off by ${this.splitsRemaining().toFixed(2)}).`,
      );
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    const isTrade = this.isTradeKind(kind);
    const input: FinanceTransactionInput = {
      ...this.model,
      accountId,
      kind,
      amount,
      transferAccountId: kind === 'Transfer' ? this.model.transferAccountId : null,
      category: this.formCategory() || 'General',
      occurredOn: new Date(this.dateValue).toISOString(),
      tags: this.tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      symbol: isTrade ? this.model.symbol?.trim().toUpperCase() || null : null,
      quantity: isTrade && this.model.quantity != null ? Number(this.model.quantity) || null : null,
      pricePerUnit:
        isTrade && this.model.pricePerUnit != null ? Number(this.model.pricePerUnit) || null : null,
      splits:
        splits.length > 0
          ? splits.map((s) => ({
              category: s.category,
              amount: Number(s.amount) || 0,
              notes: s.notes?.trim() || null,
            }))
          : null,
    };
    const isUpdate = this.editingId() != null;
    const op = isUpdate
      ? this.api.updateFinanceTransaction(this.editingId()!, input)
      : this.api.createFinanceTransaction(input);
    op.subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(isUpdate ? 'Transaction updated.' : 'Transaction added.');
        this.reset();
        this.fetch();
      },
      error: (e) => {
        this.saving.set(false);
        this.error.set(extractHttpError(e, 'Save failed.'));
      },
    });
  }

  async remove() {
    if (!this.editingId()) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Delete transaction?',
      message: 'This transaction will be removed from your account history.',
      confirmText: 'Delete',
    });
    if (!confirmed) return;
    this.api.deleteFinanceTransaction(this.editingId()!).subscribe({
      next: () => {
        this.toast.success('Transaction deleted.');
        this.reset();
        this.fetch();
      },
      error: (e) => this.error.set(extractHttpError(e, 'Delete failed.')),
    });
  }

  // ---- Bulk selection + actions ----

  isSelected(id: number) {
    return this.selectedIds().has(id);
  }
  selectedCount = computed(() => this.selectedIds().size);

  allVisibleSelected = computed(() => {
    const rows = this.filteredTransactions();
    if (rows.length === 0) return false;
    const sel = this.selectedIds();
    return rows.every((r) => sel.has(r.id));
  });

  toggleRow(id: number) {
    this.selectedIds.update((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  toggleAllVisible() {
    const rows = this.filteredTransactions();
    const allSelected = this.allVisibleSelected();
    this.selectedIds.update((set) => {
      const next = new Set(set);
      for (const r of rows) {
        if (allSelected) next.delete(r.id);
        else next.add(r.id);
      }
      return next;
    });
  }

  clearSelection() {
    this.selectedIds.set(new Set());
  }

  async bulkDelete() {
    const ids = Array.from(this.selectedIds());
    if (ids.length === 0) return;
    const confirmed = await this.confirmDialog.confirm({
      title: `Delete ${ids.length} transaction${ids.length === 1 ? '' : 's'}?`,
      message: 'The selected rows will be removed and account balances will recalculate.',
      confirmText: 'Delete',
    });
    if (!confirmed) return;
    this.bulkApplying.set(true);
    this.api.bulkFinanceTransactions({ ids, operation: 'delete' }).subscribe({
      next: (r) => {
        this.bulkApplying.set(false);
        this.toast.success(`Deleted ${r.updated} transaction${r.updated === 1 ? '' : 's'}.`);
        this.fetch();
      },
      error: (e) => {
        this.bulkApplying.set(false);
        this.error.set(extractHttpError(e, 'Bulk delete failed.'));
      },
    });
  }

  bulkApplyCategory(category: string) {
    const ids = Array.from(this.selectedIds());
    const trimmed = category.trim();
    if (ids.length === 0 || !trimmed) return;
    this.bulkApplying.set(true);
    this.api
      .bulkFinanceTransactions({ ids, operation: 'set-category', category: trimmed })
      .subscribe({
        next: (r) => {
          this.bulkApplying.set(false);
          this.toast.success(
            `Re-categorized ${r.updated} transaction${r.updated === 1 ? '' : 's'} → ${trimmed}.`,
          );
          this.fetch();
        },
        error: (e) => {
          this.bulkApplying.set(false);
          this.error.set(extractHttpError(e, 'Bulk category change failed.'));
        },
      });
  }

  bulkApplyStatus(status: FinanceTransactionStatus) {
    const ids = Array.from(this.selectedIds());
    if (ids.length === 0 || !status) return;
    this.bulkApplying.set(true);
    this.api.bulkFinanceTransactions({ ids, operation: 'set-status', status }).subscribe({
      next: (r) => {
        this.bulkApplying.set(false);
        this.toast.success(
          `Marked ${r.updated} transaction${r.updated === 1 ? '' : 's'} ${status}.`,
        );
        this.fetch();
      },
      error: (e) => {
        this.bulkApplying.set(false);
        this.error.set(extractHttpError(e, 'Bulk status change failed.'));
      },
    });
  }

  reset() {
    this.editingId.set(null);
    this.error.set(null);
    this.dateValue = new Date().toISOString().substring(0, 10);
    this.tagsRaw = '';
    this.model = this.defaultModel();
    this.splits.set([]);
    const defaultAccId = this.accounts()[0]?.id ?? 0;
    const defaultCat = this.financeCategories()[0]?.name ?? 'General';
    this.form.controls.accountId.setValue(defaultAccId);
    this.form.controls.kind.setValue('Expense');
    this.form.controls.amount.setValue(0);
    this.form.controls.category.setValue(defaultCat);
  }

  /// OCR a receipt photo and pre-fill the form with the parser's best guesses.
  /// Runs entirely in the browser via tesseract.js — no upload, no external service.
  /// We only fill fields the user hasn't touched yet, so re-scanning a second receipt
  /// doesn't silently overwrite the amount they just typed.
  async scanReceipt(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    this.ocrRunning.set(true);
    this.ocrProgress.set(0);
    try {
      const text = await this.ocr.recognize(file, (p: number) => this.ocrProgress.set(p));
      const parsed = parseReceipt(text);
      if (!parsed.payee && parsed.amount == null && !parsed.date) {
        this.toast.warning('Could not read this receipt. Try a clearer photo.');
        return;
      }
      if (parsed.payee && !this.model.payee.trim()) this.form.controls.payee.setValue(parsed.payee);
      if (parsed.amount != null && !this.formAmount()) this.onAmountChange(parsed.amount);
      if (parsed.date) this.dateValue = parsed.date;
      const filled = [
        parsed.payee && 'payee',
        parsed.amount != null && 'amount',
        parsed.date && 'date',
      ].filter(Boolean) as string[];
      this.toast.success(`Receipt scanned — filled ${filled.join(', ')}. Please verify.`);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'Could not process this image.';
      this.toast.error(message);
    } finally {
      this.ocrRunning.set(false);
      this.ocrProgress.set(0);
    }
  }

  accountCurrency(accountId: number): string {
    return this.accountCurrencyMap().get(accountId) ?? 'CHF';
  }

  sign(kind: FinanceTransactionKind) {
    if (kind === 'Income' || kind === 'Sell' || kind === 'Dividend') return '+';
    if (kind === 'Expense' || kind === 'Buy' || kind === 'Fee') return '-';
    return '';
  }

  isPositiveKind(kind: FinanceTransactionKind): boolean {
    return kind === 'Income' || kind === 'Sell' || kind === 'Dividend';
  }

  isNegativeKind(kind: FinanceTransactionKind): boolean {
    return kind === 'Expense' || kind === 'Buy' || kind === 'Fee';
  }

  private defaultModel(): FinanceTransactionInput {
    return {
      version: null,
      splits: null,
      accountId: 0,
      transferAccountId: null,
      kind: 'Expense' as FinanceTransactionKind,
      status: 'Cleared' as FinanceTransactionStatus,
      occurredOn: new Date().toISOString(),
      payee: '',
      category: 'General',
      amount: 0,
      description: '',
      notes: '',
      tags: [],
      symbol: '',
      quantity: null,
      pricePerUnit: null,
    };
  }

  private monthRange() {
    return monthToRange(this.monthFilter());
  }
}
