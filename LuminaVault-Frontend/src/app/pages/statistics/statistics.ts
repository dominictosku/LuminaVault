import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FinanceSummaryApi } from '../../core/data-access/finance-summary-api';
import { formatMoney } from '../../core/format';
import { FinanceStatistics } from '../../core/models';
import { FinanceSankeyComponent, FinanceSankeyRow } from '../../shared/sankey/finance-sankey';
import { ToastService } from '../../shared/toast/toast.service';
import { MoneyPipe } from '../../shared/money.pipe';

type SubscriptionRow = {
  category: string;
  monthlyAmount: number;
  annualAmount: number;
  count: number;
};

@Component({
  selector: 'app-statistics',
  imports: [MoneyPipe, DatePipe, DecimalPipe, NgTemplateOutlet, FinanceSankeyComponent],
  templateUrl: './statistics.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatisticsComponent {
  private api = inject(FinanceSummaryApi);
  private toast = inject(ToastService);
  stats = signal<FinanceStatistics | null>(null);

  sankeyIncome = computed<FinanceSankeyRow[]>(() =>
    (this.stats()?.transactionIncomeBreakdown ?? []).map((r) => ({
      category: r.category,
      amount: r.amount,
    })),
  );
  sankeyExpenses = computed<FinanceSankeyRow[]>(() =>
    (this.stats()?.transactionExpenseBreakdown ?? []).map((r) => ({
      category: r.category,
      amount: r.amount,
    })),
  );

  maxFlow = computed(() =>
    Math.max(
      1,
      ...(this.stats()?.monthlySeries.flatMap((m) => [m.income, m.expenses, Math.abs(m.net)]) ?? [
        1,
      ]),
    ),
  );

  maxAccount = computed(() =>
    Math.max(1, ...(this.stats()?.accountBalances.map((a) => Math.abs(a.baseBalance)) ?? [1])),
  );

  maxSubscriptionMonthly = computed(() =>
    Math.max(
      1,
      ...(this.stats()?.subscriptionCategoryBreakdown.map((r) => r.monthlyAmount) ?? [1]),
    ),
  );

  assetTotal = computed(
    () => this.stats()?.assetCategoryBreakdown.reduce((sum, row) => sum + row.amount, 0) ?? 0,
  );

  transactionExpenseTotal = computed(
    () => this.stats()?.transactionExpenseBreakdown.reduce((sum, row) => sum + row.amount, 0) ?? 0,
  );

  transactionIncomeTotal = computed(
    () => this.stats()?.transactionIncomeBreakdown.reduce((sum, row) => sum + row.amount, 0) ?? 0,
  );

  constructor() {
    this.api.financeStatistics().subscribe({
      next: (stats) => this.stats.set(stats),
      error: () => this.toast.error('Could not load statistics.'),
    });
  }

  subscriptionWidth(row: SubscriptionRow) {
    return Math.max(3, (row.monthlyAmount / this.maxSubscriptionMonthly()) * 100);
  }

  accountWidth(balance: number) {
    return Math.max(3, (Math.abs(balance) / this.maxAccount()) * 100);
  }

  share(amount: number, total: number) {
    return total <= 0 ? 0 : Math.max(2, (amount / total) * 100);
  }

  monthX(index: number) {
    const count = Math.max(this.stats()?.monthlySeries.length ?? 1, 1);
    return 56 + index * (620 / Math.max(count - 1, 1));
  }

  chartY(tick: number) {
    return 230 - tick * 190;
  }

  barHeight(value: number) {
    return Math.max(2, (value / this.maxFlow()) * 180);
  }

  barY(value: number) {
    return 230 - this.barHeight(value);
  }

  netY(value: number) {
    const normalized = (value / this.maxFlow()) * 90;
    return 140 - normalized;
  }

  shortMonth(month: string) {
    return month.split(' ')[0];
  }

  money(value: number) {
    return formatMoney(value, this.stats()?.baseCurrency ?? 'CHF');
  }
}
