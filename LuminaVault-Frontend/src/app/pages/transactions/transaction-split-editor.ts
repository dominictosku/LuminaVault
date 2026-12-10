import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TransactionSplitInput } from '../../core/models';
import { MoneyPipe } from '../../shared/money.pipe';

export type EditableSplit = TransactionSplitInput & { uid: number };

@Component({
  selector: 'app-transaction-split-editor',
  imports: [MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="text-xs uppercase tracking-wide text-violet-200 flex items-center gap-1">
          <i class="pi pi-list"></i> Split across categories
        </div>
        @if (splits().length === 0) {
          <button
            type="button"
            class="text-xs text-violet-200 hover:text-white"
            (click)="add.emit()"
          >
            + Add split
          </button>
        } @else {
          <button
            type="button"
            class="text-xs text-slate-400 hover:text-slate-200"
            (click)="clear.emit()"
          >
            Remove all
          </button>
        }
      </div>

      @if (splits().length > 0) {
        <div class="space-y-2">
          @for (s of splits(); track s.uid; let i = $index) {
            <div class="grid grid-cols-[1fr_110px_36px] gap-2 items-center">
              <select
                class="select"
                name="split-cat-{{ s.uid }}"
                [value]="s.category"
                (change)="categoryChange.emit({ index: i, category: $any($event.target).value })"
                aria-label="Split category"
              >
                @for (c of categories(); track c) {
                  <option [value]="c">{{ c }}</option>
                }
              </select>
              <input
                class="input"
                type="number"
                step="0.01"
                min="0"
                name="split-amt-{{ s.uid }}"
                [value]="s.amount"
                (input)="amountChange.emit({ index: i, amount: $any($event.target).valueAsNumber })"
                aria-label="Split amount"
              />
              <button
                type="button"
                class="btn btn-ghost !p-2"
                title="Remove split"
                aria-label="Remove split"
                (click)="remove.emit(i)"
              >
                <i class="pi pi-times"></i>
              </button>
            </div>
          }
        </div>
        <div class="flex items-center justify-between text-xs gap-2 pt-1">
          <div class="text-slate-400">
            Total: {{ total() | money: currency() }}
            @if (balanced()) {
              <span class="text-emerald-300 ml-1">· balanced</span>
            } @else {
              <span class="text-amber-300 ml-1"
                >· {{ remaining() >= 0 ? 'short' : 'over' }}
                {{ remaining() | money: currency() }}</span
              >
            }
          </div>
          <div class="flex gap-2">
            @if (!balanced()) {
              <button
                type="button"
                class="text-xs text-violet-200 hover:text-white"
                (click)="autoBalance.emit()"
              >
                Auto-balance
              </button>
            }
            <button
              type="button"
              class="text-xs text-violet-200 hover:text-white"
              (click)="add.emit()"
            >
              + Row
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class TransactionSplitEditorComponent {
  splits = input.required<EditableSplit[]>();
  categories = input<string[]>([]);
  currency = input('CHF');
  total = input(0);
  remaining = input(0);
  balanced = input(true);

  add = output<void>();
  clear = output<void>();
  remove = output<number>();
  autoBalance = output<void>();
  categoryChange = output<{ index: number; category: string }>();
  amountChange = output<{ index: number; amount: number }>();
}
