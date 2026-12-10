import { Injectable, OnDestroy } from '@angular/core';
import type { Worker } from 'tesseract.js';
import { userPreferences } from './user-preferences';

export abstract class ReceiptOcr {
  abstract recognize(file: File, onProgress?: (fraction: number) => void): Promise<string>;
}

@Injectable()
export class TesseractReceiptOcr extends ReceiptOcr implements OnDestroy {
  private worker?: Worker;
  private language?: string;
  private queue: Promise<unknown> = Promise.resolve();
  private idle?: ReturnType<typeof setTimeout>;
  private progress?: (fraction: number) => void;
  private destroyed = false;

  recognize(file: File, onProgress?: (fraction: number) => void): Promise<string> {
    clearTimeout(this.idle);
    const run = this.queue.then(async () => {
      clearTimeout(this.idle);
      if (this.destroyed) throw new Error('OCR has been closed.');
      this.progress = onProgress;
      const language = userPreferences().ocrLanguage;
      try {
        if (this.worker && this.language !== language) await this.release();
        if (!this.worker) {
          const { createWorker, OEM } = await import('tesseract.js');
          const base = `${location.origin}/tesseract`;
          this.worker = await createWorker(language, OEM.LSTM_ONLY, {
            workerPath: `${base}/worker.min.js`,
            corePath: `${base}/core`,
            langPath: `${base}/lang`,
            logger: (msg) => {
              if (msg.status === 'recognizing text') this.progress?.(msg.progress ?? 0);
            },
          });
          this.language = language;
        }
        return (await this.worker.recognize(file)).data.text ?? '';
      } catch (error) {
        await this.release();
        throw error;
      } finally {
        this.progress = undefined;
        this.idle = setTimeout(() => {
          void this.release();
        }, 120_000);
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }
  ngOnDestroy() {
    this.destroyed = true;
    clearTimeout(this.idle);
    void this.queue.finally(() => this.release());
  }
  private async release() {
    const worker = this.worker;
    this.worker = undefined;
    await worker?.terminate();
  }
}
