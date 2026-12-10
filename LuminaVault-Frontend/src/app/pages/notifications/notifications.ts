import { DatePipe, NgClass } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { NotificationsApi } from '../../core/data-access/notifications-api';
import { Notification, NotificationSeverity, NotificationStatus } from '../../core/models';
import { NotificationCenterService } from '../../shared/notifications/notification-center.service';
import { ToastService } from '../../shared/toast/toast.service';

type Filter = 'unread' | 'all' | 'dismissed';

@Component({
  selector: 'app-notifications',
  imports: [DatePipe, NgClass],
  templateUrl: './notifications.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationsComponent {
  private api = inject(NotificationsApi);
  private center = inject(NotificationCenterService);
  private router = inject(Router);
  private toast = inject(ToastService);

  items = signal<Notification[]>([]);
  loading = signal(true);
  scanning = signal(false);
  filter = signal<Filter>('unread');

  filteredItems = computed(() => {
    const f = this.filter();
    const list = this.items();
    if (f === 'dismissed') return list.filter((n) => n.status === 'Dismissed');
    if (f === 'unread') return list.filter((n) => n.status === 'Unread');
    return list.filter((n) => n.status !== 'Dismissed');
  });

  unreadCount = computed(() => this.items().filter((n) => n.status === 'Unread').length);

  constructor() {
    this.fetch();
  }

  fetch() {
    this.loading.set(true);
    // Pull both active and dismissed in parallel so filter pills switch without re-fetching.
    forkJoin({
      active: this.api.list({ limit: 500 }),
      dismissed: this.api.list({ status: 'Dismissed', limit: 200 }),
    }).subscribe({
      next: ({ active, dismissed }) => {
        const merged = [...active, ...dismissed];
        const seen = new Set<number>();
        this.items.set(merged.filter((n) => !seen.has(n.id) && seen.add(n.id)));
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('Could not load notifications.');
      },
    });
  }

  setFilter(f: Filter) {
    this.filter.set(f);
  }

  open(n: Notification) {
    if (n.status === 'Unread') {
      this.api.markRead(n.id).subscribe({
        next: (updated) => {
          this.replace(updated);
          this.center.refresh();
        },
        error: () => this.toast.error('Could not mark notification as read.'),
      });
    }
    if (n.link) this.router.navigateByUrl(n.link);
  }

  dismiss(n: Notification, event: MouseEvent) {
    event.stopPropagation();
    this.api.dismiss(n.id).subscribe({
      next: (updated) => {
        this.replace(updated);
        this.center.refresh();
      },
      error: () => this.toast.error('Could not dismiss notification.'),
    });
  }

  remove(n: Notification, event: MouseEvent) {
    event.stopPropagation();
    this.api.remove(n.id).subscribe({
      next: () => {
        this.items.update((list) => list.filter((item) => item.id !== n.id));
        this.toast.success('Notification removed.');
        this.center.refresh();
      },
      error: () => this.toast.error('Could not remove notification.'),
    });
  }

  markAllRead() {
    this.api.markAllRead().subscribe({
      next: () => {
        this.toast.success('All notifications marked as read.');
        this.fetch();
        this.center.refresh();
      },
      error: () => this.toast.error('Could not mark all notifications as read.'),
    });
  }

  scan() {
    this.scanning.set(true);
    this.api.scan().subscribe({
      next: () => {
        this.scanning.set(false);
        this.toast.success('Rescan complete.');
        this.fetch();
        this.center.refresh();
      },
      error: () => {
        this.scanning.set(false);
        this.toast.error('Rescan failed.');
      },
    });
  }

  toneClasses(severity: NotificationSeverity): Record<string, boolean> {
    return {
      'border-sky-500/30 bg-sky-500/5': severity === 'Info',
      'border-amber-500/40 bg-amber-500/5': severity === 'Warning',
      'border-red-500/40 bg-red-500/5': severity === 'Critical',
    };
  }

  severityIcon(severity: NotificationSeverity): string {
    return severity === 'Critical'
      ? 'pi-exclamation-triangle text-red-300'
      : severity === 'Warning'
        ? 'pi-exclamation-circle text-amber-300'
        : 'pi-info-circle text-sky-300';
  }

  isUnread(s: NotificationStatus) {
    return s === 'Unread';
  }

  private replace(updated: Notification) {
    this.items.update((list) => list.map((n) => (n.id === updated.id ? updated : n)));
  }
}
