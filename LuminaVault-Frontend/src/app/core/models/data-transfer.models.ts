export type {
  BankCsvImportResult,
  BankCsvPreviewResult,
  OdsImportResult,
  OdsPreviewResult,
  OdsPreviewSheet,
} from './api.generated';

export interface OdsMappedImportRequest {
  sheetName: string;
  target: string;
  columns: Record<string, string>;
}

export interface BankCsvImportRequest {
  accountId: number;
  columns: Record<string, string>;
  defaultCategory: string | null;
  status: string;
}
