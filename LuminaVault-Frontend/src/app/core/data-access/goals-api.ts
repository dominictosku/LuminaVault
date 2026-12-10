import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { SavingsGoal, SavingsGoalInput } from '../models';

@Injectable({ providedIn: 'root' })
export class GoalsApi {
  private http = inject(HttpClient);

  listGoals(includeInactive = false) {
    return this.http.get<SavingsGoal[]>('/api/finance/goals', {
      params: includeInactive ? new HttpParams().set('includeInactive', true) : undefined,
    });
  }

  createGoal(input: SavingsGoalInput) {
    return this.http.post<SavingsGoal>('/api/finance/goals', input);
  }

  updateGoal(id: number, input: SavingsGoalInput) {
    return this.http.put<SavingsGoal>(`/api/finance/goals/${id}`, input);
  }

  deleteGoal(id: number) {
    return this.http.delete<void>(`/api/finance/goals/${id}`);
  }
}
