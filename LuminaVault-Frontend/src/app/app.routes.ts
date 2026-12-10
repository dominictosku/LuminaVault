import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login').then((m) => m.LoginComponent),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.ShellComponent),
    children: [
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./pages/dashboard/dashboard').then((m) => m.DashboardComponent),
      },
      {
        path: 'items',
        loadComponent: () => import('./pages/items/items').then((m) => m.ItemsComponent),
      },
      {
        path: 'transactions',
        loadComponent: () =>
          import('./pages/transactions/transactions').then((m) => m.TransactionsComponent),
      },
      {
        path: 'monthly-summaries',
        loadComponent: () =>
          import('./pages/monthly-summaries/monthly-summaries').then(
            (m) => m.MonthlySummariesComponent,
          ),
      },
      {
        path: 'statistics',
        loadComponent: () =>
          import('./pages/statistics/statistics').then((m) => m.StatisticsComponent),
      },
      {
        path: 'budgets',
        loadComponent: () => import('./pages/budgets/budgets').then((m) => m.BudgetsComponent),
      },
      {
        path: 'goals',
        loadComponent: () => import('./pages/goals/goals').then((m) => m.GoalsComponent),
      },
      {
        path: 'loans',
        loadComponent: () => import('./pages/loans/loans').then((m) => m.LoansComponent),
      },
      {
        path: 'tax',
        loadComponent: () => import('./pages/tax/tax').then((m) => m.TaxComponent),
      },
      {
        path: 'accounts',
        loadComponent: () => import('./pages/accounts/accounts').then((m) => m.AccountsComponent),
      },
      {
        path: 'subscriptions',
        loadComponent: () =>
          import('./pages/subscriptions/subscriptions').then((m) => m.SubscriptionsComponent),
      },
      {
        path: 'holdings',
        loadComponent: () => import('./pages/holdings/holdings').then((m) => m.HoldingsComponent),
      },
      {
        path: 'forecast',
        loadComponent: () => import('./pages/forecast/forecast').then((m) => m.ForecastComponent),
      },
      {
        path: 'notifications',
        loadComponent: () =>
          import('./pages/notifications/notifications').then((m) => m.NotificationsComponent),
      },
      {
        path: 'data',
        loadComponent: () => import('./pages/data/data').then((m) => m.DataComponent),
      },
      {
        path: 'settings',
        loadComponent: () => import('./pages/settings/settings').then((m) => m.SettingsComponent),
      },
      {
        path: 'items/new',
        loadComponent: () => import('./pages/items/item-form').then((m) => m.ItemFormComponent),
      },
      {
        path: 'items/:id',
        loadComponent: () => import('./pages/items/item-form').then((m) => m.ItemFormComponent),
      },
      {
        path: 'planner',
        loadComponent: () =>
          import('./pages/planner/planner-entry').then((m) => m.PlannerEntryComponent),
      },
      {
        path: 'rooms',
        loadComponent: () => import('./pages/rooms/rooms').then((m) => m.RoomsComponent),
      },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
