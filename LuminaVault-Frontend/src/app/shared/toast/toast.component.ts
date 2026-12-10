import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastKind, ToastService } from './toast.service';

const TONE_CLASSES: Record<ToastKind, string> = {
  success: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-100',
  error: 'bg-red-950/80 border-red-500/40 text-red-100',
  warning: 'bg-amber-950/80 border-amber-500/40 text-amber-100',
  info: 'bg-slate-900/80 border-slate-500/40 text-slate-100',
};

const ICON_CLASSES: Record<ToastKind, string> = {
  success: 'pi pi-check-circle text-emerald-300',
  error: 'pi pi-exclamation-circle text-red-300',
  warning: 'pi pi-exclamation-triangle text-amber-300',
  info: 'pi pi-info-circle text-slate-300',
};

@Component({
  selector: 'app-toast-outlet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="fixed top-4 right-4 z-[60] flex flex-col gap-2 pointer-events-none max-w-[90vw] sm:max-w-md"
      aria-live="polite"
      aria-atomic="false"
    >
      @for (toast of toasts.toasts(); track toast.id) {
        <div
          [class]="
            'pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-lg shadow-lg border backdrop-blur-md text-sm ' +
            toneClass(toast.kind)
          "
          [attr.role]="toast.kind === 'error' ? 'alert' : 'status'"
        >
          <i [class]="iconFor(toast.kind) + ' mt-0.5'" aria-hidden="true"></i>
          <div class="flex-1 break-words">{{ toast.message }}</div>
          <button
            type="button"
            (click)="toasts.dismiss(toast.id)"
            class="opacity-60 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <i class="pi pi-times text-xs" aria-hidden="true"></i>
          </button>
        </div>
      }
    </div>
  `,
})
export class ToastOutletComponent {
  protected toasts = inject(ToastService);

  protected toneClass(kind: ToastKind): string {
    return TONE_CLASSES[kind];
  }

  protected iconFor(kind: ToastKind): string {
    return ICON_CLASSES[kind];
  }
}
