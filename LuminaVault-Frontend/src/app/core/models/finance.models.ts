import type {
  BillingIntervalUnit,
  FinanceAccountType,
  FinanceTransactionKind,
  FinanceTransactionStatus,
  LoanStatus,
  SavingsGoalStatus,
  SubscriptionStatus,
} from './api.generated';

export type {
  AccountBalanceSnapshotDto as AccountBalanceSnapshot,
  AccountBalanceSnapshotInput,
  BillingIntervalUnit,
  BudgetOverviewDto as FinanceBudgetOverview,
  CashFlowForecast,
  FinanceAccountDto as FinanceAccount,
  FinanceAccountInput,
  FinanceAccountType,
  FinanceBudgetDto as FinanceBudget,
  FinanceBudgetInput,
  FinanceStatisticsDto as FinanceStatistics,
  FinanceSummaryDto as FinanceSummary,
  FinanceTransactionDto as FinanceTransaction,
  FinanceTransactionInput,
  FinanceTransactionKind,
  FinanceTransactionStatus,
  ForecastEvent,
  ForecastPoint,
  HoldingAllocationDto as HoldingAllocation,
  HoldingAnalyticsDto as HoldingAnalytics,
  HoldingAnalyticsTotals,
  HoldingDto as Holding,
  HoldingPerformerDto as HoldingPerformer,
  HoldingPriceInput,
  LoanDto as Loan,
  LoanInput,
  LoanScheduleDto as LoanSchedule,
  LoanScheduleRowDto as LoanScheduleRow,
  LoanStatus,
  MonthlyAccountSummaryDto as MonthlyAccountSummary,
  MonthlyAccountSummaryInput,
  MonthlyReconciliationInput,
  NetWorthSnapshotDto as NetWorthSnapshot,
  ProviderStatus as PriceProviderStatus,
  RefreshError as HoldingRefreshError,
  RefreshResult as HoldingRefreshResult,
  RefreshSkipped as HoldingRefreshSkipped,
  SavingsGoalDto as SavingsGoal,
  SavingsGoalInput,
  SavingsGoalStatus,
  SubscriptionDto as Subscription,
  SubscriptionGenerateDueResult,
  SubscriptionGenerateTransactionInput,
  SubscriptionGenerateTransactionResult,
  SubscriptionInput,
  SubscriptionStatus,
  TaxAccountBalanceRow,
  TaxCategoryTotalRow,
  TaxExportDto as TaxExport,
  TaxHoldingRow,
  TransactionPageDto as FinanceTransactionPage,
  TransactionSplitDto as TransactionSplit,
  TransactionSplitInput,
} from './api.generated';

export const FINANCE_ACCOUNT_TYPES: FinanceAccountType[] = [
  'Checking',
  'Savings',
  'Cash',
  'CreditCard',
  'Investment',
  'Crypto',
  'Loan',
  'Other',
];

export const FINANCE_TRANSACTION_KINDS: FinanceTransactionKind[] = [
  'Income',
  'Expense',
  'Transfer',
  'Buy',
  'Sell',
  'Dividend',
  'Fee',
];
export const TRADE_TRANSACTION_KINDS: FinanceTransactionKind[] = ['Buy', 'Sell', 'Dividend', 'Fee'];
export const CASH_TRANSACTION_KINDS: FinanceTransactionKind[] = ['Income', 'Expense', 'Transfer'];

export const INVESTMENT_ACCOUNT_TYPES: FinanceAccountType[] = ['Investment', 'Crypto'];
export const isInvestmentAccount = (type: FinanceAccountType | null | undefined) =>
  type === 'Investment' || type === 'Crypto';

export const FINANCE_TRANSACTION_STATUSES: FinanceTransactionStatus[] = [
  'Pending',
  'Cleared',
  'Reconciled',
];

export const SUBSCRIPTION_STATUSES: SubscriptionStatus[] = ['Active', 'Paused', 'Cancelled'];

export const SAVINGS_GOAL_STATUSES: SavingsGoalStatus[] = [
  'Active',
  'Paused',
  'Achieved',
  'Cancelled',
];

export const LOAN_STATUSES: LoanStatus[] = ['Active', 'PaidOff', 'Closed'];

export const SPLITTABLE_TRANSACTION_KINDS: FinanceTransactionKind[] = ['Income', 'Expense'];
export const supportsSplits = (kind: FinanceTransactionKind | null | undefined) =>
  kind === 'Income' || kind === 'Expense';

export const BILLING_INTERVAL_UNITS: BillingIntervalUnit[] = ['Day', 'Week', 'Month', 'Year'];

export interface SubscriptionIntervalPreset {
  label: string;
  unit: BillingIntervalUnit;
  count: number;
}

export const SUBSCRIPTION_INTERVAL_PRESETS: SubscriptionIntervalPreset[] = [
  { label: 'Weekly', unit: 'Week', count: 1 },
  { label: 'Monthly', unit: 'Month', count: 1 },
  { label: 'Quarterly', unit: 'Month', count: 3 },
  { label: 'Half-year', unit: 'Month', count: 6 },
  { label: 'Yearly', unit: 'Year', count: 1 },
];
