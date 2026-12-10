import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SettingsApi } from '../../core/data-access/settings-api';
import { ExchangeRate, ExchangeRateInput } from '../../core/models';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import { CrudFormController } from '../../shared/crud-form/crud-form.controller';
import { ToastService } from '../../shared/toast/toast.service';

@Component({
  selector: 'app-settings-rates',
  imports: [FormsModule, DatePipe],
  providers: [CrudFormController],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
      <section class="surface p-5">
        <div class="flex items-center justify-between mb-4">
          <h2 class="font-medium flex items-center gap-2">
            <i class="pi pi-tags text-violet-300"></i> Exchange rates
          </h2>
          <button type="button" class="btn btn-primary" (click)="reset()">
            <i class="pi pi-plus"></i> Rate
          </button>
        </div>

        @if (loading()) {
          <div class="space-y-2">
            @for (_ of [1, 2, 3, 4]; track _) {
              <div class="surface-muted h-12 animate-pulse"></div>
            }
          </div>
        } @else if (rates().length === 0) {
          <div class="text-sm text-slate-500">No exchange rates yet. CHF is the base currency.</div>
        } @else {
          <div class="divide-y divide-white/5">
            @for (rate of rates(); track rate.id) {
              <button
                type="button"
                class="w-full py-3 flex items-center gap-3 text-left hover:bg-white/5 px-2 rounded-lg transition"
                (click)="edit(rate)"
              >
                <span class="font-mono font-medium w-16">{{ rate.currency }}</span>
                <span class="text-sm text-slate-300 flex-1"
                  >1 {{ rate.currency }} = {{ rate.rateToBase }} CHF</span
                >
                <span class="text-xs text-slate-500"
                  >from {{ rate.effectiveDate | date: 'MMM d, y' }}</span
                >
              </button>
            }
          </div>
        }
      </section>

      <aside class="surface p-5 h-fit">
        <h2 class="font-medium flex items-center gap-2 mb-4">
          <i class="pi pi-calculator text-violet-300"></i>
          {{ editingId() ? 'Edit rate' : 'New rate' }}
        </h2>

        <form (ngSubmit)="save()" class="space-y-4">
          <div>
            <label class="label">Currency</label>
            <input
              class="input"
              name="currency"
              [(ngModel)]="model.currency"
              placeholder="USD"
              maxlength="8"
              required
            />
          </div>
          <div>
            <label class="label">Rate to CHF</label>
            <input
              class="input"
              type="number"
              step="0.00000001"
              min="0"
              name="rateToBase"
              [(ngModel)]="model.rateToBase"
              required
            />
            <div class="text-xs text-slate-500 mt-1">
              Example: if 1 USD equals 0.91 CHF, enter 0.91.
            </div>
          </div>
          <div>
            <label class="label">Effective date</label>
            <input
              class="input"
              type="date"
              name="rateEffectiveDate"
              [(ngModel)]="effectiveDate"
              required
            />
          </div>
          @if (error()) {
            <div
              class="text-red-300 text-sm bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2"
            >
              {{ error() }}
            </div>
          }
          <div class="flex gap-2">
            @if (editingId()) {
              <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="saving()">
                <i class="pi pi-trash"></i>
              </button>
            }
            <button type="button" class="btn btn-ghost flex-1 justify-center" (click)="reset()">
              Cancel
            </button>
            <button
              class="btn btn-primary flex-1 justify-center"
              type="submit"
              [disabled]="saving()"
            >
              @if (saving()) {
                <i class="pi pi-spin pi-spinner"></i>
              } @else {
                <i class="pi pi-check"></i>
              }
              Save
            </button>
          </div>
        </form>
      </aside>
    </div>
  `,
})
export class SettingsRatesComponent {
  private api = inject(SettingsApi);
  private refStore = inject(FinanceReferenceStore);
  private toast = inject(ToastService);
  protected crud = inject<CrudFormController<ExchangeRateInput, ExchangeRate>>(CrudFormController);
  protected editingId = this.crud.editingId;
  protected saving = this.crud.saving;
  protected error = this.crud.error;

  rates = signal<ExchangeRate[]>([]);
  loading = signal(true);
  effectiveDate = new Date().toISOString().substring(0, 10);
  model: ExchangeRateInput = this.defaultModel();

  constructor() {
    this.crud.configure({
      create: (input) => this.api.createExchangeRate(input),
      update: (id, input) => this.api.updateExchangeRate(id, input),
      delete: (id) => this.api.deleteExchangeRate(id),
      toastSubject: 'Exchange rate',
      saveErrorFallback: 'Save failed.',
      onSaved: () => {
        this.reset();
        this.fetch(true);
      },
      onRemoved: () => {
        this.reset();
        this.fetch(true);
      },
    });
    this.fetch();
  }

  fetch(force = false) {
    this.loading.set(true);
    this.refStore.loadExchangeRates(force).subscribe({
      next: (rows) => {
        this.rates.set(rows);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('Could not load exchange rates.');
      },
    });
  }

  edit(rate: ExchangeRate) {
    this.crud.startEdit(rate.id);
    this.effectiveDate = rate.effectiveDate.substring(0, 10);
    this.model = {
      currency: rate.currency,
      effectiveDate: rate.effectiveDate,
      rateToBase: rate.rateToBase,
    };
  }

  save() {
    if (!this.model.currency.trim() || Number(this.model.rateToBase) <= 0) {
      this.crud.error.set('Currency and a positive rate are required.');
      return;
    }
    this.crud.save({
      currency: this.model.currency.trim().toUpperCase(),
      effectiveDate: new Date(this.effectiveDate).toISOString(),
      rateToBase: Number(this.model.rateToBase),
    });
  }

  remove() {
    this.crud.remove({
      title: 'Delete exchange rate?',
      message:
        'Amounts in this currency will fall back to 1:1 in aggregate CHF totals until a rate is added again.',
      confirmText: 'Delete',
    });
  }

  reset() {
    this.crud.cancel();
    this.effectiveDate = new Date().toISOString().substring(0, 10);
    this.model = this.defaultModel();
  }

  private defaultModel(): ExchangeRateInput {
    return { currency: 'EUR', effectiveDate: new Date().toISOString(), rateToBase: 0.95 };
  }
}
