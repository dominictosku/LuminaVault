import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  Notification,
  NotificationCounts,
  NotificationScanResult,
  NotificationStatus,
} from '../models';

@Injectable({ providedIn: 'root' })
export class NotificationsApi {
  private http = inject(HttpClient);

  list(opts: { status?: NotificationStatus; limit?: number } = {}) {
    let params = new HttpParams();
    if (opts.status) params = params.set('status', opts.status);
    if (opts.limit != null) params = params.set('limit', opts.limit);
    return this.http.get<Notification[]>('/api/notifications', { params });
  }

  counts() {
    return this.http.get<NotificationCounts>('/api/notifications/counts');
  }

  markRead(id: number) {
    return this.http.post<Notification>(`/api/notifications/${id}/read`, {});
  }

  dismiss(id: number) {
    return this.http.post<Notification>(`/api/notifications/${id}/dismiss`, {});
  }

  markAllRead() {
    return this.http.post<{ updated: number }>('/api/notifications/mark-all-read', {});
  }

  remove(id: number) {
    return this.http.delete<void>(`/api/notifications/${id}`);
  }

  scan() {
    return this.http.post<NotificationScanResult>('/api/notifications/scan', {});
  }
}
