import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { MonthlySummariesApi } from '../../core/data-access/monthly-summaries-api';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import {
  FinanceAccount,
  MonthlyAccountSummary,
  MonthlyAccountSummaryInput,
} from '../../core/models';
import { CrudFormController } from '../../shared/crud-form/crud-form.controller';
import { ToastService } from '../../shared/toast/toast.service';
import { MoneyPipe } from '../../shared/money.pipe';

@Component({
  selector: 'app-monthly-summaries',
  imports: [FormsModule, MoneyPipe, DatePipe],
  templateUrl: './monthly-summaries.html',
  providers: [CrudFormController],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MonthlySummariesComponent {
  private api = inject(MonthlySummariesApi);
  private refStore = inject(FinanceReferenceStore);
  private toast = inject(ToastService);
  protected crud =
    inject<CrudFormController<MonthlyAccountSummaryInput, MonthlyAccountSummary>>(
      CrudFormController,
    );
  // Pass-through signals so the template keeps reading editingId()/saving()/error() unchanged.
  protected editingId = this.crud.editingId;
  protected saving = this.crud.saving;
  protected error = this.crud.error;
  accounts = signal<FinanceAccount[]>([]);
  summaries = signal<MonthlyAccountSummary[]>([]);
  loading = signal(true);
  reconciling = signal(false);
  editingSummary = signal<MonthlyAccountSummary | null>(null);
  accountFilter: number | null = null;
  yearFilter = signal<number | null>(null);
  monthPickerValue = signal(new Date().toISOString().substring(0, 10));
  reconciliationNotes = '';

  // Signal-backed form fields that feed computed previews.
  selectedAccountId = signal(0);
  income = signal(0);
  expenses = signal(0);
  model: MonthlyAccountSummaryInput = this.defaultModel();

  netPreview = computed(() => (Number(this.income()) || 0) - (Number(this.expenses()) || 0));
  currencyPreview = computed(
    () => this.accounts().find((a) => a.id === this.selectedAccountId())?.currency ?? 'CHF',
  );
  selectedMonthLabel = computed(() =>
    new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(
      new Date(this.monthStartIso()),
    ),
  );

  availableYears = computed(() => {
    return Array.from(
      new Set(
        this.summaries()
          .map((s) => new Date(s.month).getFullYear())
          .filter((year) => !Number.isNaN(year)),
      ),
    ).sort((a, b) => b - a);
  });
  filteredSummaries = computed(() => {
    const year = this.yearFilter();
    if (!year) return this.summaries();
    return this.summaries().filter((s) => new Date(s.month).getFullYear() === year);
  });

  constructor() {
    this.crud.configure({
      create: (input) => this.api.createMonthlySummary(input),
      update: (id, input) => this.api.updateMonthlySummary(id, input),
      delete: (id) => this.api.deleteMonthlySummary(id),
      toastSubject: 'Monthly summary',
      saveErrorFallback: 'Save failed.',
      onSaved: () => {
        this.reset();
        this.fetchSummaries();
      },
      onRemoved: () => {
        this.reset();
        this.fetchSummaries();
      },
    });
    forkJoin({
      accounts: this.refStore.loadAccounts(),
      summaries: this.api.listMonthlySummaries(),
    }).subscribe({
      next: (r) => {
        this.accounts.set(r.accounts);
        this.summaries.set(r.summaries);
        if (r.accounts[0]) {
          this.selectedAccountId.set(r.accounts[0].id);
          this.model.accountId = r.accounts[0].id;
        }
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  fetchSummaries() {
    this.loading.set(true);
    this.api.listMonthlySummaries({ accountId: this.accountFilter || undefined }).subscribe({
      next: (summaries) => {
        this.summaries.set(summaries);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  newSummary() {
    this.reset();
  }

  editSummary(summary: MonthlyAccountSummary) {
    this.crud.startEdit(summary.id);
    this.editingSummary.set(summary);
    this.reconciliationNotes = summary.reconciliationNotes ?? '';
    this.monthPickerValue.set(summary.month.substring(0, 10));
    this.selectedAccountId.set(summary.accountId);
    this.income.set(summary.income);
    this.expenses.set(summary.expenses);
    this.model = {
      accountId: summary.accountId,
      month: summary.month,
      income: summary.income,
      expenses: summary.expenses,
      openingBalance: summary.openingBalance ?? null,
      closingBalance: summary.closingBalance ?? null,
      notes: summary.notes ?? '',
    };
  }

  save() {
    const accountId = this.selectedAccountId();
    if (!accountId) {
      this.error.set('Choose an account.');
      return;
    }
    this.crud.save({
      ...this.model,
      accountId,
      month: this.monthStartIso(),
      income: Number(this.income()) || 0,
      expenses: Number(this.expenses()) || 0,
      openingBalance: this.model.openingBalance == null ? null : Number(this.model.openingBalance),
      closingBalance: this.model.closingBalance == null ? null : Number(this.model.closingBalance),
    });
  }

  remove() {
    this.crud.remove({
      title: 'Delete monthly summary?',
      message: 'This monthly income and expense summary will be removed.',
      confirmText: 'Delete',
    });
  }

  reconcile(isReconciled: boolean) {
    const id = this.editingId();
    if (!id) return;
    this.reconciling.set(true);
    this.error.set(null);
    this.api
      .reconcileMonthlySummary(id, {
        isReconciled,
        notes: this.reconciliationNotes,
      })
      .subscribe({
        next: (summary) => {
          this.reconciling.set(false);
          this.editingSummary.set(summary);
          this.toast.success(isReconciled ? 'Summary reconciled.' : 'Reconciliation cleared.');
          this.fetchSummaries();
        },
        error: (e) => {
          this.reconciling.set(false);
          this.error.set(e?.error?.error ?? 'Reconciliation failed.');
        },
      });
  }

  reset() {
    this.crud.cancel();
    this.editingSummary.set(null);
    this.reconciliationNotes = '';
    this.monthPickerValue.set(new Date().toISOString().substring(0, 10));
    this.income.set(0);
    this.expenses.set(0);
    this.model = this.defaultModel();
    const firstId = this.accounts()[0]?.id ?? 0;
    this.selectedAccountId.set(firstId);
    this.model.accountId = firstId;
  }

  private monthStartIso() {
    const [year, month] = this.monthPickerValue().split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, 1)).toISOString();
  }

  private defaultModel(): MonthlyAccountSummaryInput {
    return {
      accountId: 0,
      month: new Date().toISOString(),
      income: 0,
      expenses: 0,
      openingBalance: null,
      closingBalance: null,
      notes: '',
    };
  }
}
