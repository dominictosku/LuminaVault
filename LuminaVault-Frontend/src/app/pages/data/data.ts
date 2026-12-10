import { BackupVerification } from '../../core/models/api.generated';
import { extractHttpError } from '../../core/format';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DataTransferApi } from '../../core/data-access/data-transfer-api';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import { downloadHttpBlobResponse, extractBlobHttpError } from '../../core/file-download';
import {
  BankCsvImportResult,
  BankCsvPreviewResult,
  FinanceAccount,
  FinanceTransactionStatus,
  OdsImportResult,
  OdsPreviewResult,
  OdsPreviewSheet,
} from '../../core/models';
import { ToastService } from '../../shared/toast/toast.service';

@Component({
  selector: 'app-data',
  imports: [FormsModule],
  templateUrl: './data.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DataComponent {
  private api = inject(DataTransferApi);
  private refStore = inject(FinanceReferenceStore);
  private toast = inject(ToastService);
  backupPassphrase = '';
  restorePassphrase = '';
  restorePassword = '';
  restoreConfirmation = '';
  restoreFile: File | null = null;
  verifying = signal(false);
  restoring = signal(false);
  verifiedBackup = signal<BackupVerification | null>(null);
  restoreMessage = signal('');
  exporting = signal(false);
  backingUp = signal(false);
  importing = signal(false);
  previewing = signal(false);
  error = signal<string | null>(null);
  result = signal<OdsImportResult | null>(null);
  csvResult = signal<BankCsvImportResult | null>(null);
  preview = signal<OdsPreviewResult | null>(null);
  csvPreview = signal<BankCsvPreviewResult | null>(null);
  selectedFile = signal<File | null>(null);
  selectedCsvFile = signal<File | null>(null);
  accounts = signal<FinanceAccount[]>([]);
  selectedSheetName = '';
  target = '';
  columns: Record<string, string> = {};
  csvColumns: Record<string, string> = {};
  csvAccountId: number | null = null;
  csvDefaultCategory = 'Imported';
  csvStatus: FinanceTransactionStatus = 'Cleared';

  targets = [
    'Accounts',
    'Transactions',
    'Holdings',
    'Monthly summaries',
    'Subscriptions',
    'Assets',
    'Finance categories',
    'Asset categories',
  ];
  targetFields: Record<string, string[]> = {
    Accounts: [
      'Name',
      'Institution',
      'Type',
      'Currency',
      'Starting balance',
      'Balance',
      'Color',
      'Notes',
      'Archived',
    ],
    Transactions: [
      'Date',
      'Kind',
      'Account',
      'Transfer account',
      'Payee',
      'Category',
      'Amount',
      'Status',
      'Description',
      'Notes',
      'Tags',
      'Symbol',
      'Quantity',
      'Price per unit',
    ],
    Holdings: [
      'Account',
      'Symbol',
      'Name',
      'Quantity',
      'Average cost',
      'Last price',
      'Last price at',
      'Provider ID',
      'Notes',
    ],
    'Monthly summaries': [
      'Month',
      'Account',
      'Income',
      'Expenses',
      'Opening balance',
      'Closing balance',
      'Notes',
    ],
    Subscriptions: [
      'Name',
      'Category',
      'Provider',
      'Account',
      'Amount',
      'Currency',
      'Interval days',
      'Started on',
      'Next due',
      'Auto renew',
      'Status',
      'Notes',
    ],
    Assets: [
      'Name',
      'Category',
      'Description',
      'Brand',
      'Model',
      'Serial number',
      'Value',
      'Purchase date',
      'Warranty until',
      'Quantity',
      'Notes',
      'Tags',
    ],
    'Finance categories': ['Name', 'Color', 'Sort order'],
    'Asset categories': ['Name', 'Color', 'Sort order'],
  };
  csvFields = [
    'Date',
    'Payee',
    'Amount',
    'Debit',
    'Credit',
    'Category',
    'Description',
    'Notes',
    'Tags',
    'Status',
  ];
  csvStatuses: FinanceTransactionStatus[] = ['Pending', 'Cleared', 'Reconciled'];

  constructor() {
    this.refStore.loadAccounts().subscribe({
      next: (accounts) => {
        this.accounts.set(accounts);
        this.csvAccountId = accounts[0]?.id ?? null;
      },
    });
  }

  chooseRestore(input: HTMLInputElement) {
    this.restoreFile = input.files?.[0] ?? null;
    this.verifiedBackup.set(null);
    this.restoreMessage.set('');
  }
  verifyBackup() {
    if (!this.restoreFile || this.verifying()) return;
    this.verifying.set(true);
    this.error.set(null);
    this.verifiedBackup.set(null);
    this.api.verifyBackup(this.restoreFile, this.restorePassphrase).subscribe({
      next: (result) => {
        this.verifying.set(false);
        this.verifiedBackup.set(result);
        this.restorePassphrase = '';
      },
      error: (error) => {
        this.verifying.set(false);
        this.error.set(extractHttpError(error, 'Backup verification failed.'));
      },
    });
  }
  restoreBackup() {
    const backup = this.verifiedBackup();
    if (!backup || this.restoring()) return;
    this.restoring.set(true);
    this.error.set(null);
    this.api
      .restoreBackup(backup.restoreId, this.restorePassword, this.restoreConfirmation)
      .subscribe({
        next: (result) => {
          this.restoring.set(false);
          this.restorePassword = '';
          this.verifiedBackup.set(null);
          this.restoreMessage.set(result.message);
        },
        error: (error) => {
          this.restoring.set(false);
          this.restorePassword = '';
          this.error.set(extractHttpError(error, 'Could not stage restore.'));
        },
      });
  }

  export() {
    this.exporting.set(true);
    this.error.set(null);
    this.api.exportOds().subscribe({
      next: (response) => {
        this.exporting.set(false);
        const fileName = downloadHttpBlobResponse(
          response,
          `LuminaVault-export-${new Date().toISOString().substring(0, 10)}.ods`,
        );
        if (fileName) this.toast.success(`Exported ${fileName}.`);
      },
      error: async (e) => {
        this.exporting.set(false);
        this.error.set(await extractBlobHttpError(e, 'Export failed.'));
      },
    });
  }

  downloadBackup() {
    this.backingUp.set(true);
    this.error.set(null);
    this.api.downloadBackup(this.backupPassphrase).subscribe({
      next: (response) => {
        this.backingUp.set(false);
        const fileName = downloadHttpBlobResponse(
          response,
          `luminavault-backup-${new Date().toISOString().substring(0, 10)}.zip`,
        );
        if (fileName) this.toast.success(`Downloaded ${fileName}.`);
      },
      error: async (e) => {
        this.backingUp.set(false);
        this.error.set(await extractBlobHttpError(e, 'Backup download failed.'));
      },
    });
  }

  import(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    this.importing.set(true);
    this.error.set(null);
    this.result.set(null);
    this.csvResult.set(null);
    this.api.importOds(file).subscribe({
      next: (result) => {
        this.importing.set(false);
        this.result.set(result);
        input.value = '';
      },
      error: (e) => {
        this.importing.set(false);
        input.value = '';
        this.error.set(e?.error?.error ?? 'Import failed.');
      },
    });
  }

  previewImport(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    this.selectedFile.set(file);
    this.previewing.set(true);
    this.error.set(null);
    this.result.set(null);
    this.csvResult.set(null);
    this.preview.set(null);
    this.api.previewOds(file).subscribe({
      next: (result) => {
        this.previewing.set(false);
        this.preview.set(result);
        const first = result.sheets[0];
        if (first) this.selectSheet(first);
        input.value = '';
      },
      error: (e) => {
        this.previewing.set(false);
        input.value = '';
        this.error.set(e?.error?.error ?? 'Preview failed.');
      },
    });
  }

  selectSheet(sheet: OdsPreviewSheet) {
    this.selectedSheetName = sheet.name;
    this.target = sheet.suggestedTarget || this.targets[0];
    this.autoMap();
  }

  selectedSheet() {
    return this.preview()?.sheets.find((s) => s.name === this.selectedSheetName) ?? null;
  }

  fields() {
    return this.targetFields[this.target] ?? [];
  }

  autoMap() {
    const sheet = this.selectedSheet();
    if (!sheet) return;
    this.columns = {};
    for (const field of this.fields()) {
      const match = sheet.headers.find((h) => this.normalize(h) === this.normalize(field));
      this.columns[field] = match ?? '';
    }
  }

  importMapped() {
    const file = this.selectedFile();
    if (!file || !this.selectedSheetName || !this.target) return;
    this.importing.set(true);
    this.error.set(null);
    this.csvResult.set(null);
    this.api
      .importMappedOds(file, {
        sheetName: this.selectedSheetName,
        target: this.target,
        columns: this.columns,
      })
      .subscribe({
        next: (result) => {
          this.importing.set(false);
          this.result.set(result);
        },
        error: (e) => {
          this.importing.set(false);
          this.error.set(e?.error?.error ?? 'Mapped import failed.');
        },
      });
  }

  previewBankCsv(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    this.selectedCsvFile.set(file);
    this.previewing.set(true);
    this.error.set(null);
    this.result.set(null);
    this.csvResult.set(null);
    this.csvPreview.set(null);
    this.api.previewBankCsv(file).subscribe({
      next: (result) => {
        this.previewing.set(false);
        this.csvPreview.set(result);
        this.csvColumns = { ...result.suggestedColumns };
        input.value = '';
      },
      error: (e) => {
        this.previewing.set(false);
        input.value = '';
        this.error.set(e?.error?.error ?? 'CSV preview failed.');
      },
    });
  }

  importBankCsv() {
    const file = this.selectedCsvFile();
    if (!file || !this.csvAccountId) {
      this.error.set('Choose a CSV file and destination account.');
      return;
    }
    this.importing.set(true);
    this.error.set(null);
    this.api
      .importBankCsv(file, {
        accountId: this.csvAccountId,
        columns: this.csvColumns,
        defaultCategory: this.csvDefaultCategory || null,
        status: this.csvStatus,
      })
      .subscribe({
        next: (result) => {
          this.importing.set(false);
          this.csvResult.set(result);
        },
        error: (e) => {
          this.importing.set(false);
          this.error.set(e?.error?.error ?? 'CSV import failed.');
        },
      });
  }

  private normalize(value: string) {
    return value.toLowerCase().replace(/[^a-z0-9]/g, '');
  }
}
