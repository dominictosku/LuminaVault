import { DatePipe, DecimalPipe, NgClass } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TaxApi } from '../../core/data-access/tax-api';
import { downloadBlob, extractBlobHttpError } from '../../core/file-download';
import { extractHttpError } from '../../core/format';
import { TaxExport } from '../../core/models';
import { MoneyPipe } from '../../shared/money.pipe';

@Component({
  selector: 'app-tax',
  imports: [FormsModule, MoneyPipe, DecimalPipe, DatePipe, NgClass],
  templateUrl: './tax.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxComponent {
  private api = inject(TaxApi);

  year = signal(new Date().getFullYear() - 1);
  bundle = signal<TaxExport | null>(null);
  loading = signal(false);
  downloading = signal(false);
  error = signal<string | null>(null);

  yearOptions = computed(() => {
    const current = new Date().getFullYear();
    return Array.from({ length: 7 }, (_, i) => current - i);
  });

  totalWealth = computed(() => {
    const b = this.bundle();
    return b ? b.totalSecuritiesValue + b.totalCashBalance : 0;
  });

  baseCurrency = computed(() => {
    const b = this.bundle();
    return b?.accountBalances[0]?.currency ?? 'CHF';
  });

  constructor() {
    this.load();
  }

  setYear(year: number) {
    this.year.set(year);
    this.load();
  }

  load() {
    this.loading.set(true);
    this.error.set(null);
    this.api.taxExport(this.year()).subscribe({
      next: (b) => {
        this.bundle.set(b);
        this.loading.set(false);
      },
      error: (e) => {
        this.loading.set(false);
        this.error.set(extractHttpError(e, 'Failed to load tax bundle.'));
      },
    });
  }

  downloadOds() {
    this.downloading.set(true);
    this.api.taxExportOds(this.year()).subscribe({
      next: (blob) => {
        this.downloading.set(false);
        downloadBlob(blob, `LuminaVault-tax-${this.year()}.ods`);
      },
      error: async (e) => {
        this.downloading.set(false);
        this.error.set(await extractBlobHttpError(e, 'Download failed.'));
      },
    });
  }

  staleClass(stale: boolean) {
    return { 'text-amber-200': stale, 'text-slate-300': !stale };
  }
}
