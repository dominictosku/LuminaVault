import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { AttachmentsApi } from '../../core/data-access/attachments-api';
import { extractHttpError } from '../../core/format';
import { DocumentAttachment } from '../../core/models';
import { ProtectedMediaService } from '../../core/protected-media.service';
import { ToastService } from '../toast/toast.service';

/**
 * Shared document-attachments panel used by both Inventory items and Finance subscriptions.
 * Encapsulates file picking, upload progress, authenticated media preview, and deletion.
 */
@Component({
  selector: 'app-document-attachments-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (variant() === 'card') {
      <div class="glass rounded-2xl p-5">
        <h3 class="font-medium flex items-center gap-2 mb-4">
          <i class="pi pi-paperclip text-violet-300"></i> {{ heading() }}
        </h3>
        @if (enabled()) {
          <input
            #fileInput
            type="file"
            class="hidden"
            accept=".pdf,.txt,.csv,.ods,.xlsx,.doc,.docx,image/*"
            (change)="onFileSelected(fileInput)"
          />
          <button
            type="button"
            class="btn btn-ghost w-full justify-center"
            (click)="fileInput.click()"
            [disabled]="uploading()"
          >
            @if (uploading()) {
              <i class="pi pi-spin pi-spinner"></i> Uploading…
            } @else {
              <i class="pi pi-upload"></i> {{ uploadLabel() }}
            }
          </button>
          @if (attachments().length) {
            <div class="space-y-2 mt-3">
              @for (attachment of attachments(); track attachment.id) {
                <div class="surface-muted p-3 flex items-center gap-3">
                  <i class="pi pi-file text-violet-300"></i>
                  <button
                    type="button"
                    class="text-sm flex-1 truncate hover:text-violet-300 text-left"
                    (click)="open(attachment)"
                  >
                    {{ attachment.originalFileName }}
                  </button>
                  <button
                    type="button"
                    class="btn btn-danger !py-1 !px-2 text-xs"
                    aria-label="Remove document"
                    (click)="remove(attachment.id)"
                  >
                    <i class="pi pi-trash"></i>
                  </button>
                </div>
              }
            </div>
          }
        } @else {
          <p class="text-xs text-slate-400">{{ disabledHint() }}</p>
        }
      </div>
    } @else {
      <div class="surface-muted p-3 space-y-3">
        <div class="flex items-center justify-between gap-3">
          <div>
            <div class="font-medium text-sm">{{ heading() }}</div>
            @if (subtitle()) {
              <div class="text-xs text-slate-500">{{ subtitle() }}</div>
            }
          </div>
          <input
            #fileInput
            type="file"
            class="hidden"
            accept=".pdf,.txt,.csv,.ods,.xlsx,.doc,.docx,image/*"
            (change)="onFileSelected(fileInput)"
          />
          <button
            type="button"
            class="btn btn-ghost px-3"
            aria-label="Upload document"
            (click)="fileInput.click()"
            [disabled]="uploading()"
          >
            @if (uploading()) {
              <i class="pi pi-spin pi-spinner"></i>
            } @else {
              <i class="pi pi-upload"></i>
            }
          </button>
        </div>
        @if (attachments().length) {
          <div class="space-y-2">
            @for (attachment of attachments(); track attachment.id) {
              <div class="flex items-center gap-2 text-sm">
                <i class="pi pi-file text-amber-300"></i>
                <button
                  type="button"
                  class="flex-1 truncate hover:text-amber-300 text-left"
                  (click)="open(attachment)"
                >
                  {{ attachment.originalFileName }}
                </button>
                <button
                  type="button"
                  class="btn btn-danger !py-1 !px-2 text-xs"
                  aria-label="Remove document"
                  (click)="remove(attachment.id)"
                >
                  <i class="pi pi-trash"></i>
                </button>
              </div>
            }
          </div>
        }
      </div>
    }
  `,
})
export class DocumentAttachmentsPanelComponent {
  private attachmentsApi = inject(AttachmentsApi);
  private media = inject(ProtectedMediaService);
  private toast = inject(ToastService);

  attachments = input<DocumentAttachment[]>([]);
  enabled = input(true);
  variant = input<'card' | 'compact'>('card');
  heading = input('Documents');
  subtitle = input('');
  uploadLabel = input('Upload receipt or document');
  disabledHint = input('Save first to upload documents.');
  uploadFn = input.required<(file: File) => Observable<DocumentAttachment>>();

  changed = output<void>();
  uploadError = output<string>();

  uploading = signal(false);

  onFileSelected(inputEl: HTMLInputElement) {
    const file = inputEl.files?.[0];
    if (!file || !this.enabled()) return;
    this.uploading.set(true);
    this.uploadFn()(file).subscribe({
      next: () => {
        this.uploading.set(false);
        inputEl.value = '';
        this.toast.success('Document uploaded.');
        this.changed.emit();
      },
      error: (e) => {
        this.uploading.set(false);
        inputEl.value = '';
        const message = extractHttpError(e, 'Upload failed.');
        this.uploadError.emit(message);
      },
    });
  }

  remove(id: number) {
    this.attachmentsApi.deleteAttachment(id).subscribe({
      next: () => {
        this.toast.success('Document removed.');
        this.changed.emit();
      },
      error: (e) => this.toast.error(extractHttpError(e, 'Could not remove document.')),
    });
  }

  open(attachment: DocumentAttachment) {
    this.media.open(this.attachmentsApi.attachmentUrl(attachment));
  }
}
