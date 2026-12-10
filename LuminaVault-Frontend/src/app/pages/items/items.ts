import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink, ActivatedRoute } from '@angular/router';
import { EMPTY, Subject, catchError, debounceTime, switchMap } from 'rxjs';
import { InventoryApi } from '../../core/data-access/inventory-api';
import { Item } from '../../core/models';
import { NotificationCenterService } from '../../shared/notifications/notification-center.service';
import { ProtectedMediaSrcDirective } from '../../shared/protected-media-src.directive';
import { ToastService } from '../../shared/toast/toast.service';
import { MoneyPipe } from '../../shared/money.pipe';

type ItemFilter = 'all' | 'needsCharging';

@Component({
  selector: 'app-items',
  imports: [FormsModule, RouterLink, MoneyPipe, DatePipe, ProtectedMediaSrcDirective],
  templateUrl: './items.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemsComponent {
  protected api = inject(InventoryApi);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private center = inject(NotificationCenterService);

  items = signal<Item[]>([]);
  loading = signal(true);
  filter = signal<ItemFilter>('all');
  // Base64 cursor for the next page of older items, or null when the server has
  // nothing more for the current query.
  nextCursor = signal<string | null>(null);
  loadingMore = signal(false);
  query = '';
  skel = Array(6);

  needsChargingCount = computed(() => this.items().filter((i) => i.needsBatteryCharge).length);

  filteredItems = computed(() => {
    const f = this.filter();
    const list = this.items();
    if (f === 'needsCharging') return list.filter((i) => i.needsBatteryCharge);
    return list;
  });

  private searchTrigger = new Subject<void>();
  private fetchTrigger = new Subject<void>();

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      this.filter.set(params.get('needsBatteryCharge') === 'true' ? 'needsCharging' : 'all');
    });
    this.fetchTrigger
      .pipe(
        switchMap(() => {
          this.loading.set(true);
          return this.api.listItems({ q: this.query.trim() || undefined }).pipe(
            catchError(() => {
              this.loading.set(false);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((page) => {
        this.items.set(page.items);
        this.nextCursor.set(page.nextCursor);
        this.loading.set(false);
      });

    this.searchTrigger.pipe(debounceTime(250), takeUntilDestroyed()).subscribe(() => this.fetch());
    this.fetch();
  }

  fetch() {
    this.fetchTrigger.next();
  }

  loadMore() {
    const cursor = this.nextCursor();
    if (!cursor || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.api.listItems({ q: this.query.trim() || undefined, cursor }).subscribe({
      next: (page) => {
        this.items.update((existing) => [...existing, ...page.items]);
        this.nextCursor.set(page.nextCursor);
        this.loadingMore.set(false);
      },
      error: () => this.loadingMore.set(false),
    });
  }

  setFilter(f: ItemFilter) {
    this.filter.set(f);
  }

  chargeItem(item: Item, event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.api.chargeItem(item.id).subscribe({
      next: (updated) => {
        this.items.update((list) => list.map((i) => (i.id === updated.id ? updated : i)));
        this.toast.success(`Battery charged for ${item.name}.`);
        this.center.refresh();
      },
      error: () => this.toast.error('Failed to mark as charged.'),
    });
  }

  onQuery(_: string) {
    this.searchTrigger.next();
  }
}
