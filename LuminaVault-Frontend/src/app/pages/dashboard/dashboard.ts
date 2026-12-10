import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FinanceSummaryApi } from '../../core/data-access/finance-summary-api';
import { NetWorthApi } from '../../core/data-access/net-worth-api';
import { formatMoney } from '../../core/format';
import { FinanceSummary, NetWorthSnapshot } from '../../core/models';
import { buildSvgAreaPaths, computeChartBounds } from '../../shared/charts/svg-line-chart';
import { ToastService } from '../../shared/toast/toast.service';
import { MoneyPipe } from '../../shared/money.pipe';

const CHART_WIDTH = 1000;
const CHART_HEIGHT = 220;
const CHART_PAD_X = 16;
const CHART_PAD_Y = 12;

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, MoneyPipe, DatePipe, DecimalPipe],
  templateUrl: './dashboard.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  private summaryApi = inject(FinanceSummaryApi);
  private netWorthApi = inject(NetWorthApi);
  private toast = inject(ToastService);
  summary = signal<FinanceSummary | null>(null);
  netWorthHistory = signal<NetWorthSnapshot[]>([]);
  netWorthLoading = signal(true);
  capturingSnapshot = signal(false);
  today = new Date();

  // Chart geometry constants are exposed for the template to keep viewBox in sync.
  readonly chartWidth = CHART_WIDTH;
  readonly chartHeight = CHART_HEIGHT;

  maxFlow = computed(() =>
    Math.max(1, ...(this.summary()?.monthlySeries.flatMap((m) => [m.income, m.expenses]) ?? [1])),
  );

  maxCategory = computed(() =>
    Math.max(1, ...(this.summary()?.categoryBreakdown.map((c) => c.amount) ?? [1])),
  );

  netWorthBounds = computed(() =>
    computeChartBounds(
      this.netWorthHistory().map((p) => p.netWorth),
      false,
    ),
  );

  private netWorthPaths = computed(() =>
    buildSvgAreaPaths(
      this.netWorthHistory().map((p) => p.netWorth),
      this.netWorthBounds(),
      CHART_WIDTH,
      CHART_HEIGHT,
      CHART_PAD_X,
      CHART_PAD_Y,
    ),
  );

  netWorthLinePath = computed(() => this.netWorthPaths().linePath);
  netWorthAreaPath = computed(() => this.netWorthPaths().areaPath);

  netWorthDelta = computed(() => {
    const points = this.netWorthHistory();
    if (points.length < 2) return null;
    const first = points[0].netWorth;
    const last = points[points.length - 1].netWorth;
    const abs = last - first;
    const pct = first === 0 ? null : (abs / Math.abs(first)) * 100;
    return { abs, pct };
  });

  constructor() {
    this.summaryApi.financeSummary().subscribe({
      next: (s) => this.summary.set(s),
      error: () => this.toast.error('Could not load dashboard summary.'),
    });
    this.loadHistory();
  }

  loadHistory() {
    this.netWorthLoading.set(true);
    this.netWorthApi.netWorthHistory().subscribe({
      next: (rows) => {
        this.netWorthHistory.set(rows);
        this.netWorthLoading.set(false);
      },
      error: () => this.netWorthLoading.set(false),
    });
  }

  captureSnapshot() {
    this.capturingSnapshot.set(true);
    this.netWorthApi.captureNetWorthSnapshot().subscribe({
      next: (snapshot) => {
        this.netWorthHistory.update((list) => {
          const without = list.filter(
            (s) => s.snapshotDate.substring(0, 10) !== snapshot.snapshotDate.substring(0, 10),
          );
          return [...without, snapshot].sort((a, b) =>
            a.snapshotDate.localeCompare(b.snapshotDate),
          );
        });
        this.capturingSnapshot.set(false);
        this.toast.success('Net worth snapshot captured.');
      },
      error: () => {
        this.capturingSnapshot.set(false);
        this.toast.error('Could not capture net worth snapshot.');
      },
    });
  }

  money(value: number | null | undefined) {
    return formatMoney(value, this.summary()?.baseCurrency ?? 'CHF');
  }

  barHeight(value: number) {
    return Math.max(3, (value / this.maxFlow()) * 100);
  }

  categoryWidth(value: number) {
    return Math.max(5, (value / this.maxCategory()) * 100);
  }

  transactionSign(kind: string) {
    return kind === 'Income' ? '+' : kind === 'Expense' ? '-' : '';
  }
}
