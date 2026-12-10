import { A11yModule } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { catchError, forkJoin, of, switchMap, timer } from 'rxjs';
import { InventoryApi } from '../core/data-access/inventory-api';
import { TransactionsApi } from '../core/data-access/transactions-api';
import { SubscriptionsApi } from '../core/data-access/subscriptions-api';
import { FinanceReferenceStore } from '../core/stores/finance-reference.store';
import { UserPreferencesService } from '../core/user-preferences';

type Command = {
  label: string;
  path?: string;
  query?: Record<string, string>;
  action?: () => void;
};
const routes = [
  'Dashboard',
  'Transactions',
  'Monthly summaries',
  'Statistics',
  'Subscriptions',
  'Budgets',
  'Goals',
  'Forecast',
  'Loans',
  'Tax',
  'Accounts',
  'Holdings',
  'Items',
  'Rooms',
  'Planner',
  'Notifications',
  'Data',
  'Settings',
];

@Component({
  selector: 'app-command-palette',
  imports: [A11yModule, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <button
      class="fixed bottom-4 right-4 z-30 btn btn-ghost surface shadow-lg"
      type="button"
      (click)="show()"
      aria-label="Search and commands (Control or Command K)"
    >
      <i class="pi pi-search"></i><span class="hidden sm:inline">Ctrl / ⌘ K</span>
    </button>
    @if (open()) {
      <div
        class="fixed inset-0 z-[70] bg-black/70 flex items-start justify-center pt-[12vh] px-4"
        (click)="close()"
      >
        <section
          class="surface p-4 w-full max-w-xl"
          role="dialog"
          aria-modal="true"
          aria-label="Search and commands"
          cdkTrapFocus
          [cdkTrapFocusAutoCapture]="true"
          (click)="$event.stopPropagation()"
        >
          <input
            class="input w-full"
            cdkFocusInitial
            [formControl]="search"
            placeholder="Search pages, items, transactions…"
            aria-label="Search commands"
            aria-controls="command-results"
          />
          <div id="command-results" class="max-h-[55vh] overflow-auto mt-3" role="list">
            @for (command of results(); track $index) {
              <button
                type="button"
                class="w-full text-left rounded-lg px-3 py-2 hover:bg-white/10"
                [class.bg-white/10]="active() === $index"
                (click)="run(command)"
                role="listitem"
              >
                {{ command.label }}
              </button>
            }
            @if (!results().length) {
              <p class="p-3 text-slate-400">No results.</p>
            }
          </div>
          <p class="text-xs text-slate-400 mt-3">↑ ↓ to choose · Enter to open · Escape to close</p>
        </section>
      </div>
    }
  `,
})
export class CommandPaletteComponent {
  private router = inject(Router);
  private inventory = inject(InventoryApi);
  private transactions = inject(TransactionsApi);
  private subscriptions = inject(SubscriptionsApi);
  private references = inject(FinanceReferenceStore);
  private preferences = inject(UserPreferencesService);
  readonly open = signal(false);
  readonly search = new FormControl('', { nonNullable: true });
  readonly active = signal(0);
  private query = signal('');
  private remote = signal<Command[]>([]);
  private commands: Command[] = [
    ...routes.map((label) => ({ label, path: '/' + label.toLowerCase().replaceAll(' ', '-') })),
    { label: 'New item', path: '/items/new' },
    { label: 'New expense', path: '/transactions', query: { action: 'new' } },
    { label: 'Toggle balance privacy', action: () => this.preferences.togglePrivacy() },
    { label: 'Batteries needing charge', path: '/items', query: { needsBatteryCharge: 'true' } },
  ];
  readonly results = computed(() => [
    ...this.commands.filter((c) => c.label.toLowerCase().includes(this.query().toLowerCase())),
    ...this.remote(),
  ]);
  constructor() {
    this.search.valueChanges
      .pipe(
        switchMap((q) => {
          this.query.set(q.trim());
          this.active.set(0);
          this.remote.set([]);
          return timer(200).pipe(switchMap(() => of(q.trim())));
        }),
        switchMap((q) =>
          !this.open() || q.length < 2
            ? of([] as Command[])
            : forkJoin({
                items: this.inventory
                  .listItems({ q, pageSize: 5 })
                  .pipe(catchError(() => of({ items: [] }))),
                transactions: this.transactions
                  .listFinanceTransactions({ q, pageSize: 5 })
                  .pipe(catchError(() => of({ items: [] }))),
                accounts: this.references.loadAccounts().pipe(catchError(() => of([]))),
                subscriptions: this.subscriptions
                  .listSubscriptions(true)
                  .pipe(catchError(() => of([]))),
              }).pipe(
                switchMap((data) =>
                  of([
                    ...data.items.items.map((i) => ({
                      label: `Item · ${i.name}`,
                      path: `/items/${i.id}`,
                    })),
                    ...data.transactions.items.map((t) => ({
                      label: `Transaction · ${t.payee}`,
                      path: '/transactions',
                      query: { q: t.payee },
                    })),
                    ...data.accounts
                      .filter((a) => a.name.toLowerCase().includes(q.toLowerCase()))
                      .slice(0, 5)
                      .map((a) => ({ label: `Account · ${a.name}`, path: '/accounts' })),
                    ...data.subscriptions
                      .filter((s) => s.name.toLowerCase().includes(q.toLowerCase()))
                      .slice(0, 5)
                      .map((s) => ({
                        label: `Subscription · ${s.name}`,
                        path: '/subscriptions',
                        query: { q: s.name },
                      })),
                  ]),
                ),
              ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((results) => this.remote.set(results));
  }
  show() {
    this.open.set(true);
    this.search.setValue('');
  }
  close() {
    this.open.set(false);
    this.search.setValue('');
  }
  run(command: Command) {
    this.close();
    if (command.action) command.action();
    else if (command.path)
      void this.router.navigate([command.path], { queryParams: command.query });
  }
  onKey(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (this.open()) this.close();
      else this.show();
      return;
    }
    if (!this.open()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const count = this.results().length;
      if (count)
        this.active.update((i) => (i + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
    }
    if (
      event.key === 'Enter' &&
      event.target instanceof HTMLInputElement &&
      this.results()[this.active()]
    ) {
      event.preventDefault();
      this.run(this.results()[this.active()]);
    }
  }
}
