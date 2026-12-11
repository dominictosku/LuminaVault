// AUTO-GENERATED from openapi/v1.json by scripts/generate-api-types.mjs.
// Do not edit by hand — update backend DTOs, refresh openapi/v1.json with
// `LUMINA_WRITE_OPENAPI=1 dotnet test --filter OpenApiContractTests`,
// and run `node scripts/generate-api-types.mjs`.

export interface AccountBalanceSnapshotDto {
  id: number;
  accountId: number;
  accountName: string | null;
  currency: string;
  snapshotDate: string;
  actualBalance: number;
  expectedBalance: number;
  difference: number;
  isReconciled: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccountBalanceSnapshotInput {
  accountId: number;
  snapshotDate: string;
  actualBalance: number;
  isReconciled: boolean;
  notes?: string | null;
}

export interface AppInfoDto {
  app: string;
  version: string;
}

export interface AssetCategoryDto {
  id: number;
  name: string;
  color: string;
  sortOrder: number;
  createdAt: string;
}

export interface AssetCategoryInput {
  name: string;
  color: string;
  sortOrder: number;
}

export interface AuthRequest {
  username?: string | null;
  password?: string | null;
  setupSecret?: string | null;
  totpCode?: string | null;
  recoveryCode?: string | null;
  challengeToken?: string | null;
}

export interface AuthResponse {
  token: string;
  username: string;
  refreshToken?: string | null;
}

export interface AuthStatusResponse {
  hasUser: boolean;
  requiresSetupSecret: boolean;
}

export interface BackupExportRequest {
  passphrase?: string | null;
}

export interface BackupRestoreRequest {
  restoreId: string;
  password: string;
  confirmation: string;
}

export interface BackupRestoreResponse {
  restartRequired: boolean;
  message: string;
}

export interface BackupVerification {
  restoreId: string;
  createdAt: string;
  files: number;
  bytes: number;
  includesEncryptionKeys: boolean;
}

export interface BankCsvImportResult {
  transactions: number;
  duplicates: number;
  skipped: number;
  warnings: string[];
}

export interface BankCsvPreviewResult {
  headers: string[];
  sampleRows: string[][];
  suggestedColumns: Record<string, string>;
}

export type BillingIntervalUnit = "Day" | "Week" | "Month" | "Year";

export interface BudgetOverviewDto {
  month: string;
  totalBudget: number;
  totalSpent: number;
  remaining: number;
  rows: FinanceBudgetDto[];
}

export interface BulkTransactionInput {
  ids: number[];
  operation: string;
  category?: string | null;
  status?: null | FinanceTransactionStatus;
}

export interface BulkTransactionResultDto {
  matched: number;
  updated: number;
}

export interface CashFlowForecast {
  generatedAt: string;
  from: string;
  to: string;
  days: number;
  baseCurrency: string;
  startingBalance: number;
  endingBalance: number;
  netChange: number;
  lowestBalance: number;
  lowestDate: string;
  eventCount: number;
  daily: ForecastPoint[];
  events: ForecastEvent[];
}

export interface CategoryBreakdownStatDto {
  category: string;
  amount: number;
  count: number;
  average: number;
}

export interface ChangePasswordRequest {
  currentPassword?: string | null;
  newPassword?: string | null;
}

export interface ContainerDto {
  id: number;
  furnitureId: number;
  name: string;
  description: string | null;
  itemCount: number;
}

export interface ContainerInput {
  name: string;
  description?: string | null;
}

export interface DesktopCompatibility {
  apiVersion: number;
  version: string;
  minimumClientApi: number;
  maximumClientApi: number;
}

export interface DeviceSessionDto {
  id: string;
  device: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}

export interface DocumentAttachmentDto {
  id: number;
  originalFileName: string;
  url: string;
  contentType: string;
  size: number;
  uploadedAt: string;
}

export interface ExchangeRateDto {
  id: number;
  currency: string;
  effectiveDate: string;
  rateToBase: number;
  updatedAt: string;
}

export interface ExchangeRateInput {
  currency: string;
  effectiveDate?: string | null;
  rateToBase: number;
}

export interface FinanceAccountDto {
  id: number;
  name: string;
  institution: string | null;
  type: FinanceAccountType;
  currency: string;
  startingBalance: number;
  balance: number;
  color: string;
  notes: string | null;
  isArchived: boolean;
  createdAt: string;
}

export interface FinanceAccountInput {
  name: string;
  institution?: string | null;
  type: FinanceAccountType;
  currency: string;
  startingBalance: number;
  balance: number;
  color: string;
  notes?: string | null;
  isArchived: boolean;
}

export interface FinanceAccountMixDto {
  type: string;
  balance: number;
}

export type FinanceAccountType = "Checking" | "Savings" | "Cash" | "CreditCard" | "Investment" | "Crypto" | "Loan" | "Other";

export interface FinanceBudgetDto {
  id: number;
  category: string;
  month: string;
  limitAmount: number;
  spent: number;
  remaining: number;
  usedPercent: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceBudgetInput {
  category: string;
  month: string;
  limitAmount: number;
  notes?: string | null;
}

export interface FinanceCategoryAmountDto {
  category: string;
  amount: number;
}

export interface FinanceCategoryDto {
  id: number;
  name: string;
  color: string;
  sortOrder: number;
  createdAt: string;
}

export interface FinanceCategoryInput {
  name: string;
  color: string;
  sortOrder: number;
}

export interface FinanceCategoryRuleDto {
  id: number;
  pattern: string;
  category: string;
  matchPayee: boolean;
  matchDescription: boolean;
  isActive: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceCategoryRuleInput {
  pattern: string;
  category: string;
  matchPayee: boolean;
  matchDescription: boolean;
  isActive: boolean;
  priority: number;
}

export interface FinanceStatisticsDto {
  generatedAt: string;
  rangeStart: string;
  rangeEnd: string;
  baseCurrency: string;
  fxMissingCurrencies: string[];
  totals: FinanceStatisticsTotalsDto;
  assetCategoryBreakdown: CategoryBreakdownStatDto[];
  subscriptionCategoryBreakdown: SubscriptionCategoryStatDto[];
  transactionExpenseBreakdown: CategoryBreakdownStatDto[];
  transactionIncomeBreakdown: CategoryBreakdownStatDto[];
  monthlySeries: StatisticsMonthPointDto[];
  accountBalances: StatisticsAccountBalanceDto[];
  topExpenses: TopExpenseDto[];
  subscriptionRunway: SubscriptionRunwayDto[];
}

export interface FinanceStatisticsTotalsDto {
  netWorth: number;
  accountNetWorth: number;
  holdingsMarketValue: number;
  assetValue: number;
  monthlySubscriptionCost: number;
  annualSubscriptionCost: number;
  transactionIncome: number;
  transactionExpenses: number;
  transactionNet: number;
  assetCount: number;
  activeSubscriptionCount: number;
  transactionCount: number;
  summarizedMonthCount: number;
}

export interface FinanceSummaryDto {
  netWorth: number;
  baseCurrency: string;
  fxMissingCurrencies: string[];
  accountNetWorth: number;
  inventoryValue: number;
  holdingsMarketValue: number;
  holdingsCostBasis: number;
  holdingsUnrealizedPnL: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  monthlyCashFlow: number;
  savingsRate: number;
  recurringMonthly: number;
  activeSubscriptionCount: number;
  accountCount: number;
  walletCount: number;
  investmentValue: number;
  recentTransactions: FinanceTransactionDto[];
  upcomingSubscriptions: UpcomingSubscriptionDto[];
  monthlySeries: FinanceSummaryMonthPointDto[];
  categoryBreakdown: FinanceCategoryAmountDto[];
  accountMix: FinanceAccountMixDto[];
}

export interface FinanceSummaryMonthPointDto {
  month: string;
  income: number;
  expenses: number;
  net: number;
}

export interface FinanceTransactionDto {
  id: number;
  accountId: number;
  accountName: string | null;
  transferAccountId: number | null;
  transferAccountName: string | null;
  kind: FinanceTransactionKind;
  status: FinanceTransactionStatus;
  occurredOn: string;
  payee: string;
  category: string;
  amount: number;
  description: string | null;
  notes: string | null;
  tags: string[];
  symbol: string | null;
  quantity: number | null;
  pricePerUnit: number | null;
  splits: TransactionSplitDto[];
  createdAt: string;
  updatedAt: string;
  version?: string | null;
}

export interface FinanceTransactionInput {
  accountId: number;
  transferAccountId?: number | null;
  kind: FinanceTransactionKind;
  status: FinanceTransactionStatus;
  occurredOn: string;
  payee: string;
  category: string;
  amount: number;
  description?: string | null;
  notes?: string | null;
  tags: string[];
  symbol?: string | null;
  quantity?: number | null;
  pricePerUnit?: number | null;
  splits?: TransactionSplitInput[] | null;
  version?: string | null;
}

export type FinanceTransactionKind = "Income" | "Expense" | "Transfer" | "Buy" | "Sell" | "Dividend" | "Fee";

export type FinanceTransactionStatus = "Pending" | "Cleared" | "Reconciled";

export interface ForecastEvent {
  date: string;
  source: string;
  description: string;
  accountId: number | null;
  accountName: string | null;
  amount: number;
  currency: string;
  baseAmount: number;
}

export interface ForecastPoint {
  date: string;
  balance: number;
  changeFromYesterday: number;
}

export interface FurnitureDto {
  id: number;
  roomId: number;
  name: string;
  kind: FurnitureKind;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotationY: number;
  itemCount: number;
  containerCount: number;
}

export interface FurnitureInput {
  name: string;
  kind: FurnitureKind;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotationY: number;
}

export type FurnitureKind = "Cabinet" | "Drawer" | "Shelf" | "Wardrobe" | "Desk" | "Table" | "Sofa" | "Bed" | "Box" | "Other";

export interface HealthStatusDto {
  status: string;
  database: string;
  message?: string | null;
}

export interface HoldingAllocationDto {
  name: string;
  marketValue: number;
  costBasis: number;
  totalReturn: number;
  percent: number;
}

export interface HoldingAnalyticsDto {
  generatedAt: string;
  baseCurrency: string;
  totals: HoldingAnalyticsTotals;
  allocationByAccount: HoldingAllocationDto[];
  allocationBySymbol: HoldingAllocationDto[];
  topPerformers: HoldingPerformerDto[];
  worstPerformers: HoldingPerformerDto[];
}

export interface HoldingAnalyticsTotals {
  marketValue: number;
  costBasis: number;
  unrealizedPnL: number;
  realizedPnL: number;
  dividends: number;
  fees: number;
  totalReturn: number;
  totalReturnPercent: number | null;
  positionCount: number;
}

export interface HoldingDto {
  id: number;
  accountId: number;
  accountName: string | null;
  currency: string;
  symbol: string;
  name: string | null;
  quantity: number;
  averageCost: number;
  lastPrice: number | null;
  lastPriceAt: string | null;
  providerId: string | null;
  costBasis: number;
  marketValue: number | null;
  unrealizedPnL: number | null;
  unrealizedPnLPercent: number | null;
  realizedPnL: number;
  dividends: number;
  fees: number;
  totalReturn: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HoldingPerformerDto {
  id: number;
  symbol: string;
  name: string | null;
  accountName: string;
  marketValue: number;
  costBasis: number;
  unrealizedPnL: number;
  totalReturn: number;
  returnPercent: number | null;
}

export interface HoldingPriceInput {
  lastPrice?: number | null;
  name?: string | null;
  providerId?: string | null;
  notes?: string | null;
}

export interface HouseDto {
  id: number;
  name: string;
  description: string | null;
}

export interface HouseInput {
  name: string;
  description?: string | null;
}

export interface ItemDto {
  id: number;
  name: string;
  category: string | null;
  description: string | null;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  value: number | null;
  purchaseDate: string | null;
  warrantyUntil: string | null;
  quantity: number;
  notes: string | null;
  tags: string[];
  furnitureId: number | null;
  furnitureName: string | null;
  containerId: number | null;
  containerName: string | null;
  roomId: number | null;
  roomName: string | null;
  createdAt: string;
  updatedAt: string;
  photos: ItemPhotoDto[];
  attachments: DocumentAttachmentDto[];
  modelUrl: string | null;
  hasLithiumBattery?: boolean;
  batteryChargeIntervalMonths?: number | null;
  lastChargedAt?: string | null;
  needsBatteryCharge?: boolean;
  nextBatteryChargeDue?: string | null;
  version?: string | null;
}

export interface ItemInput {
  name: string;
  category?: string | null;
  description?: string | null;
  brand?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  value?: number | null;
  purchaseDate?: string | null;
  warrantyUntil?: string | null;
  quantity: number;
  notes?: string | null;
  tags: string[];
  roomId?: number | null;
  furnitureId?: number | null;
  containerId?: number | null;
  hasLithiumBattery?: boolean;
  batteryChargeIntervalMonths?: number | null;
  lastChargedAt?: string | null;
  version?: string | null;
}

export interface ItemModelUploadDto {
  modelUrl: string;
}

export interface ItemPageDto {
  items: ItemDto[];
  nextCursor: string | null;
}

export interface ItemPhotoDto {
  id: number;
  url: string;
  contentType: string;
}

export interface ItemStatsByRoomDto {
  roomId: number;
  roomName: string;
  count: number;
}

export interface ItemStatsSummaryDto {
  totalItems: number;
  totalValue: number;
  byRoom: ItemStatsByRoomDto[];
  recent: RecentItemSummaryDto[];
}

export interface LoanDto {
  id: number;
  name: string;
  lender: string | null;
  accountId: number | null;
  accountName: string | null;
  currency: string;
  principal: number;
  annualInterestRate: number;
  termMonths: number;
  startDate: string;
  extraMonthlyPayment: number;
  monthlyPayment: number;
  currentBalance: number;
  totalInterest: number;
  totalPayments: number;
  paymentsMade: number;
  payoffDate: string;
  nextPaymentDue: number;
  nextPaymentDate: string | null;
  status: LoanStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoanInput {
  name: string;
  lender?: string | null;
  accountId?: number | null;
  currency: string;
  principal: number;
  annualInterestRate: number;
  termMonths: number;
  startDate: string;
  extraMonthlyPayment: number;
  status: LoanStatus;
  notes?: string | null;
}

export interface LoanScheduleDto {
  loanId: number;
  name: string;
  monthlyPayment: number;
  totalPayments: number;
  totalInterest: number;
  totalPrincipal: number;
  paymentsMade: number;
  payoffDate: string;
  currentBalance: number;
  nextPaymentDue: number;
  nextPaymentDate: string | null;
  rows: LoanScheduleRowDto[];
}

export interface LoanScheduleRowDto {
  paymentNumber: number;
  paymentDate: string;
  payment: number;
  principal: number;
  interest: number;
  extraPrincipal: number;
  balance: number;
}

export type LoanStatus = "Active" | "PaidOff" | "Closed";

export interface MonthlyAccountSummaryDto {
  id: number;
  accountId: number;
  accountName: string | null;
  currency: string;
  month: string;
  income: number;
  expenses: number;
  net: number;
  openingBalance: number | null;
  closingBalance: number | null;
  expectedClosingBalance: number | null;
  closingDifference: number | null;
  isReconciled: boolean;
  reconciledAt: string | null;
  reconciliationNotes: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyAccountSummaryInput {
  accountId: number;
  month: string;
  income: number;
  expenses: number;
  openingBalance?: number | null;
  closingBalance?: number | null;
  notes?: string | null;
}

export interface MonthlyReconciliationInput {
  isReconciled: boolean;
  notes?: string | null;
}

export interface NetWorthSnapshotDto {
  id: number;
  snapshotDate: string;
  accountNetWorth: number;
  holdingsMarketValue: number;
  holdingsCostBasis: number;
  inventoryValue: number;
  netWorth: number;
  currency: string;
  createdAt: string;
}

export interface NotificationCountsDto {
  unread: number;
  total: number;
}

export interface NotificationDto {
  id: number;
  type: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  link: string | null;
  source: string;
  status: NotificationStatus;
  createdAt: string;
  readAt: string | null;
  dismissedAt: string | null;
}

export interface NotificationMarkAllReadResultDto {
  updated: number;
}

export interface NotificationScanResultDto {
  touched: number;
  scannedAt: string;
}

export type NotificationSeverity = "Info" | "Warning" | "Critical";

export type NotificationStatus = "Unread" | "Read" | "Dismissed";

export interface OdsImportResult {
  accounts: number;
  transactions: number;
  holdings: number;
  monthlySummaries: number;
  subscriptions: number;
  financeCategories: number;
  assetCategories: number;
  assets: number;
  loans: number;
  warnings: string[];
}

export interface OdsPreviewResult {
  sheets: OdsPreviewSheet[];
}

export interface OdsPreviewSheet {
  name: string;
  headers: string[];
  sampleRows: string[][];
  suggestedTarget: string;
}

export interface ProviderStatus {
  name: string;
  isConfigured: boolean;
  supportedAccountTypes: string[];
}

export interface RecentItemSummaryDto {
  id: number;
  name: string;
  createdAt: string;
}

export interface RefreshError {
  holdingId: number;
  symbol: string;
  error: string;
}

export interface RefreshRequest {
  refreshToken?: string | null;
}

export interface RefreshResult {
  updated: number;
  errors: RefreshError[];
  skipped: RefreshSkipped[];
  providers: string[];
}

export interface RefreshSkipped {
  holdingId: number;
  symbol: string;
  reason: string;
}

export interface RoomDto {
  id: number;
  houseId: number;
  name: string;
  color: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}

export interface RoomInput {
  name: string;
  color: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}

export interface SavingsGoalDto {
  id: number;
  name: string;
  accountId: number | null;
  accountName: string | null;
  currency: string;
  targetAmount: number;
  currentAmount: number;
  remaining: number;
  progressPercent: number;
  targetDate: string | null;
  status: SavingsGoalStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SavingsGoalInput {
  name: string;
  accountId?: number | null;
  currency: string;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string | null;
  status: SavingsGoalStatus;
  notes?: string | null;
}

export type SavingsGoalStatus = "Active" | "Paused" | "Achieved" | "Cancelled";

export interface StatisticsAccountBalanceDto {
  account: string;
  type: string;
  balance: number;
  baseBalance: number;
  currency: string;
  color: string;
}

export interface StatisticsMonthPointDto {
  month: string;
  income: number;
  expenses: number;
  net: number;
  summaryCount: number;
  transactionCount: number;
}

export interface SubscriptionCategoryStatDto {
  category: string;
  monthlyAmount: number;
  annualAmount: number;
  count: number;
}

export interface SubscriptionDto {
  id: number;
  name: string;
  category: string;
  provider: string | null;
  accountId: number | null;
  accountName: string | null;
  amount: number;
  currency: string;
  billingIntervalUnit: BillingIntervalUnit;
  billingIntervalCount: number;
  billingIntervalDays: number;
  startedOn: string;
  nextDueOn: string;
  autoRenew: boolean;
  status: SubscriptionStatus;
  notes: string | null;
  monthlyAmount: number;
  attachments: DocumentAttachmentDto[];
  createdAt: string;
  updatedAt: string;
  version?: string | null;
}

export interface SubscriptionGenerateDueResult {
  generatedAt: string;
  throughDate: string;
  created: number;
  skipped: number;
  transactions: FinanceTransactionDto[];
  subscriptions: SubscriptionDto[];
}

export interface SubscriptionGenerateTransactionInput {
  status: FinanceTransactionStatus;
  advanceNextDueOn: boolean;
}

export interface SubscriptionGenerateTransactionResult {
  transaction: FinanceTransactionDto;
  subscription: SubscriptionDto;
}

export interface SubscriptionInput {
  name: string;
  category: string;
  provider?: string | null;
  accountId?: number | null;
  amount: number;
  currency: string;
  billingIntervalUnit?: null | BillingIntervalUnit;
  billingIntervalCount?: number | null;
  billingIntervalDays?: number | null;
  startedOn: string;
  nextDueOn: string;
  autoRenew: boolean;
  status: SubscriptionStatus;
  notes?: string | null;
  version?: string | null;
}

export interface SubscriptionRunwayDto {
  id: number;
  name: string;
  category: string;
  amount: number;
  currency: string;
  monthlyAmount: number;
  monthlyAmountBase: number;
  annualAmount: number;
  nextDueOn: string;
}

export type SubscriptionStatus = "Active" | "Paused" | "Cancelled";

export interface TaxAccountBalanceRow {
  account: string;
  currency: string;
  type: string;
  balanceAtYearEnd: number;
}

export interface TaxCategoryTotalRow {
  category: string;
  amount: number;
}

export interface TaxExportDto {
  year: number;
  asOf: string;
  holdings: TaxHoldingRow[];
  totalSecuritiesValue: number;
  accountBalances: TaxAccountBalanceRow[];
  totalCashBalance: number;
  income: TaxCategoryTotalRow[];
  totalIncome: number;
  expenses: TaxCategoryTotalRow[];
  totalExpenses: number;
  warnings: string[];
}

export interface TaxHoldingRow {
  account: string;
  symbol: string;
  name: string | null;
  quantity: number;
  averageCost: number;
  costBasis: number;
  priceAtYearEnd: number | null;
  priceAsOf: string | null;
  priceIsStale: boolean;
  estimatedValue: number | null;
  currency: string;
}

export interface TopExpenseDto {
  id: number;
  payee: string;
  category: string;
  amount: number;
  occurredOn: string;
  accountName: string | null;
}

export interface TransactionPageDto {
  items: FinanceTransactionDto[];
  nextCursor: string | null;
}

export interface TransactionSplitDto {
  id: number;
  category: string;
  amount: number;
  notes: string | null;
  sortOrder: number;
}

export interface TransactionSplitInput {
  category: string;
  amount: number;
  notes?: string | null;
}

export interface TwoFactorChallengeResponse {
  twoFactorRequired: boolean;
  error: string | null;
  challengeToken: string;
}

export interface TwoFactorDisableRequest {
  password?: string | null;
}

export interface TwoFactorDisableResponse {
  enabled: boolean;
  recoveryCodesRemaining: number;
  auth: AuthResponse;
}

export interface TwoFactorEnableRequest {
  code?: string | null;
}

export interface TwoFactorEnableResponse {
  recoveryCodes: string[];
  auth: AuthResponse;
}

export interface TwoFactorSetupResponse {
  secret: string;
  otpauthUri: string;
}

export interface TwoFactorStatusResponse {
  enabled: boolean;
  recoveryCodesRemaining: number;
}

export interface UpcomingSubscriptionDto {
  id: number;
  name: string;
  category: string;
  nextDueOn: string;
  amount: number;
  currency: string;
  monthlyAmount: number;
}
