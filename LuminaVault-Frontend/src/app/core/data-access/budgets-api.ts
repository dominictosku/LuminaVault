import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { FinanceBudget, FinanceBudgetInput, FinanceBudgetOverview } from '../models';

@Injectable({ providedIn: 'root' })
export class BudgetsApi {
  private http = inject(HttpClient);

  listBudgets(month?: string) {
    const params = month ? new HttpParams().set('month', month) : undefined;
    return this.http.get<FinanceBudget[]>('/api/finance/budgets', { params });
  }

  budgetOverview(month?: string) {
    const params = month ? new HttpParams().set('month', month) : undefined;
    return this.http.get<FinanceBudgetOverview>('/api/finance/budgets/overview', { params });
  }

  createBudget(input: FinanceBudgetInput) {
    return this.http.post<FinanceBudget>('/api/finance/budgets', input);
  }

  updateBudget(id: number, input: FinanceBudgetInput) {
    return this.http.put<FinanceBudget>(`/api/finance/budgets/${id}`, input);
  }

  deleteBudget(id: number) {
    return this.http.delete<void>(`/api/finance/budgets/${id}`);
  }
}
