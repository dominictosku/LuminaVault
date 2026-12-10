import { DatePipe, NgClass } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ForecastApi } from '../../core/data-access/forecast-api';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import { extractHttpError, formatMoney } from '../../core/format';
import { CashFlowForecast, FinanceAccount, ForecastEvent } from '../../core/models';
import { buildSvgAreaPaths, computeChartBounds } from '../../shared/charts/svg-line-chart';
import { MoneyPipe } from '../../shared/money.pipe';

const CHART_WIDTH = 1000;
const CHART_HEIGHT = 240;
const PAD_X = 16;
const PAD_Y = 16;

@Component({
  selector: 'app-forecast',
  imports: [FormsModule, RouterLink, MoneyPipe, DatePipe, NgClass],
  templateUrl: './forecast.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForecastComponent {
  private api = inject(ForecastApi);
  private refStore = inject(FinanceReferenceStore);

  forecast = signal<CashFlowForecast | null>(null);
  accounts = signal<FinanceAccount[]>([]);
  loading = signal(true);
  error = signal<string | null>(null);

  rangeDays = signal<number>(30);
  accountFilter = signal<number | null>(null);

  readonly rangeOptions = [
    { label: '14 days', days: 14 },
    { label: '30 days', days: 30 },
    { label: '60 days', days: 60 },
    { label: '90 days', days: 90 },
    { label: '180 days', days: 180 },
  ];

  readonly chartWidth = CHART_WIDTH;
  readonly chartHeight = CHART_HEIGHT;

  bounds = computed(() =>
    computeChartBounds(
      (this.forecast()?.daily ?? []).map((p) => p.balance),
      true,
    ),
  );

  zeroLineY = computed(() => {
    const { min, max } = this.bounds();
    if (min >= 0 || max <= 0) return null;
    const range = max - min;
    const spanY = CHART_HEIGHT - PAD_Y * 2;
    return PAD_Y + spanY - ((0 - min) / range) * spanY;
  });

  private paths = computed(() =>
    buildSvgAreaPaths(
      (this.forecast()?.daily ?? []).map((p) => p.balance),
      this.bounds(),
      CHART_WIDTH,
      CHART_HEIGHT,
      PAD_X,
      PAD_Y,
    ),
  );

  linePath = computed(() => this.paths().linePath);
  areaPath = computed(() => this.paths().areaPath);

  upcomingEvents = computed<ForecastEvent[]>(() => (this.forecast()?.events ?? []).slice(0, 50));

  hasNegativeProjection = computed(() => (this.forecast()?.lowestBalance ?? 0) < 0);

  constructor() {
    this.refStore.loadAccounts().subscribe({
      next: (a) => this.accounts.set(a),
      error: () => {},
    });
    this.fetch();
  }

  fetch() {
    this.loading.set(true);
    this.error.set(null);
    const accountId = this.accountFilter() ?? undefined;
    this.api.cashFlowForecast({ days: this.rangeDays(), accountId }).subscribe({
      next: (f) => {
        this.forecast.set(f);
        this.loading.set(false);
      },
      error: (e) => {
        this.error.set(extractHttpError(e, 'Could not load forecast.'));
        this.loading.set(false);
      },
    });
  }

  setRange(days: number) {
    this.rangeDays.set(days);
    this.fetch();
  }

  setAccountFilter(value: number | null) {
    this.accountFilter.set(value);
    this.fetch();
  }

  money(value: number | null | undefined) {
    return formatMoney(value, this.forecast()?.baseCurrency ?? 'CHF');
  }

  eventToneClass(amount: number): Record<string, boolean> {
    return {
      'text-emerald-300': amount > 0,
      'text-red-300': amount < 0,
      'text-slate-400': amount === 0,
    };
  }

  sourceBadgeClass(source: ForecastEvent['source']): string {
    switch (source) {
      case 'Subscription':
        return 'bg-amber-500/15 text-amber-200 border-amber-500/30';
      case 'Pending':
        return 'bg-sky-500/15 text-sky-200 border-sky-500/30';
      case 'Transfer':
        return 'bg-violet-500/15 text-violet-200 border-violet-500/30';
      default:
        return 'bg-white/10 text-slate-200 border-white/20';
    }
  }
}
