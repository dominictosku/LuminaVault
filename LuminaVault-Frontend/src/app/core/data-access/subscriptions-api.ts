import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  DocumentAttachment,
  Subscription,
  SubscriptionGenerateDueResult,
  SubscriptionGenerateTransactionInput,
  SubscriptionGenerateTransactionResult,
  SubscriptionInput,
} from '../models';

@Injectable({ providedIn: 'root' })
export class SubscriptionsApi {
  private http = inject(HttpClient);

  listSubscriptions(includeInactive = false) {
    return this.http.get<Subscription[]>('/api/finance/subscriptions', {
      params: includeInactive ? new HttpParams().set('includeInactive', true) : undefined,
    });
  }

  createSubscription(input: SubscriptionInput) {
    return this.http.post<Subscription>('/api/finance/subscriptions', input);
  }

  updateSubscription(id: number, input: SubscriptionInput) {
    return this.http.put<Subscription>(`/api/finance/subscriptions/${id}`, input);
  }

  deleteSubscription(id: number) {
    return this.http.delete<void>(`/api/finance/subscriptions/${id}`);
  }

  generateSubscriptionTransaction(id: number, input: SubscriptionGenerateTransactionInput) {
    return this.http.post<SubscriptionGenerateTransactionResult>(
      `/api/finance/subscriptions/${id}/generate-transaction`,
      input,
    );
  }

  generateDueSubscriptions(lookAheadDays?: number) {
    const params =
      lookAheadDays != null ? new HttpParams().set('lookAheadDays', lookAheadDays) : undefined;
    return this.http.post<SubscriptionGenerateDueResult>(
      '/api/finance/subscriptions/generate-due',
      {},
      { params },
    );
  }

  uploadSubscriptionAttachment(subscriptionId: number, file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<DocumentAttachment>(
      `/api/finance/subscriptions/${subscriptionId}/attachments`,
      fd,
    );
  }
}
