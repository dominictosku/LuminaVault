import { DesktopService } from './core/desktop.service';
import { DesktopControlComponent } from './shared/desktop-control/desktop-control';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConfirmDialogComponent } from './shared/confirm-dialog/confirm-dialog';
import { ToastOutletComponent } from './shared/toast/toast.component';

@Component({
  selector: 'app-root',
  imports: [DesktopControlComponent, RouterOutlet, ConfirmDialogComponent, ToastOutletComponent],
  template: `
    @if (desktop.blocked()) {
      <main class="min-h-screen bg-slate-950 text-slate-100 p-6"><app-desktop-control /></main>
    } @else {
      <router-outlet />
    }
    @if (desktop.installing()) {
      <div
        class="fixed inset-0 z-[1000] bg-slate-950/95 text-white flex items-center justify-center"
        role="alertdialog"
        aria-modal="true"
        aria-label="Installing update"
      >
        <div class="space-y-3 text-center">
          <p>Updating LuminaVault — {{ desktop.progress()?.phase ?? 'preparing' }}</p>
          @if (desktop.progress()?.total; as total) {
            <progress [value]="desktop.progress()?.downloaded ?? 0" [max]="total"></progress>
          }
          <p>Keep the app open. It will restart when ready.</p>
        </div>
      </div>
    }
    <app-confirm-dialog />
    <app-toast-outlet />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly desktop = inject(DesktopService);
}
