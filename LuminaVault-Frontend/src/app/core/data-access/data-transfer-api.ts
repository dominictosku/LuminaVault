import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { tap } from 'rxjs';
import {
  BankCsvImportRequest,
  BankCsvImportResult,
  BankCsvPreviewResult,
  OdsImportResult,
  OdsMappedImportRequest,
  OdsPreviewResult,
} from '../models';
import { ReferenceCacheBus } from '../stores/reference-cache-bus';

@Injectable({ providedIn: 'root' })
export class DataTransferApi {
  private http = inject(HttpClient);
  private cache = inject(ReferenceCacheBus);

  exportOds() {
    return this.http.get('/api/data/export/ods', {
      observe: 'response',
      responseType: 'blob',
    });
  }

  downloadBackup() {
    return this.http.get('/api/data/backup', {
      observe: 'response',
      responseType: 'blob',
    });
  }

  importOds(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<OdsImportResult>('/api/data/import/ods', fd)
      .pipe(tap(() => this.cache.invalidate('all')));
  }

  previewOds(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<OdsPreviewResult>('/api/data/import/ods/preview', fd);
  }

  importMappedOds(file: File, mapping: OdsMappedImportRequest) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mappingJson', JSON.stringify(mapping));
    return this.http.post<OdsImportResult>('/api/data/import/ods/mapped', fd)
      .pipe(tap(() => this.cache.invalidate('all')));
  }

  previewBankCsv(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<BankCsvPreviewResult>('/api/data/import/bank-csv/preview', fd);
  }

  importBankCsv(file: File, mapping: BankCsvImportRequest) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mappingJson', JSON.stringify(mapping));
    return this.http.post<BankCsvImportResult>('/api/data/import/bank-csv', fd)
      .pipe(tap(() => this.cache.invalidate('accounts')));
  }
}
