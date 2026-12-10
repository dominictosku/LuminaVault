import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FinanceTransactionStatus } from '../../core/models';

@Component({
  selector: 'app-transaction-bulk-bar',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="surface mb-3 px-4 py-3 flex flex-wrap items-center gap-3 border border-sky-500/40 bg-sky-500/5"
    >
      <span class="text-sm font-medium text-sky-100"> {{ selectedCount() }} selected </span>
      <button type="button" class="btn btn-ghost text-xs" (click)="clearSelection.emit()">
        <i class="pi pi-times"></i> Clear
      </button>
      <span class="hidden sm:inline-block h-5 w-px bg-white/10"></span>
      <div class="flex items-center gap-2">
        <select
          class="select py-1 text-sm"
          [(ngModel)]="bulkCategory"
          name="bulkCat"
          [disabled]="applying()"
        >
          <option value="">Set category…</option>
          @for (c of categories(); track c) {
            <option [value]="c">{{ c }}</option>
          }
        </select>
        <button
          type="button"
          class="btn btn-ghost text-xs"
          (click)="submitCategory()"
          [disabled]="!bulkCategory || applying()"
        >
          Apply
        </button>
      </div>
      <div class="flex items-center gap-2">
        <select
          class="select py-1 text-sm"
          [(ngModel)]="bulkStatus"
          name="bulkStatus"
          [disabled]="applying()"
        >
          <option value="">Set status…</option>
          @for (s of statuses(); track s) {
            <option [value]="s">{{ s }}</option>
          }
        </select>
        <button
          type="button"
          class="btn btn-ghost text-xs"
          (click)="submitStatus()"
          [disabled]="!bulkStatus || applying()"
        >
          Apply
        </button>
      </div>
      <span class="hidden sm:inline-block h-5 w-px bg-white/10"></span>
      <button
        type="button"
        class="btn btn-ghost text-xs text-red-200 hover:text-red-100"
        (click)="deleteSelected.emit()"
        [disabled]="applying()"
      >
        <i class="pi pi-trash"></i> Delete
      </button>
    </div>
  `,
})
export class TransactionBulkBarComponent {
  selectedCount = input.required<number>();
  categories = input<string[]>([]);
  statuses = input<FinanceTransactionStatus[]>([]);
  applying = input(false);

  clearSelection = output<void>();
  applyCategory = output<string>();
  applyStatus = output<FinanceTransactionStatus>();
  deleteSelected = output<void>();

  bulkCategory = '';
  bulkStatus: FinanceTransactionStatus | '' = '';

  submitCategory() {
    const category = this.bulkCategory.trim();
    if (!category) return;
    this.applyCategory.emit(category);
    this.bulkCategory = '';
  }

  submitStatus() {
    if (!this.bulkStatus) return;
    this.applyStatus.emit(this.bulkStatus);
    this.bulkStatus = '';
  }
}
