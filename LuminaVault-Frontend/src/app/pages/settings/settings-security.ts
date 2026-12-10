import { concatMap, from, map } from 'rxjs';
import { DeviceSessionDto } from '../../core/models/api.generated';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/auth.service';
import { AuthApi } from '../../core/data-access/auth-api';
import { extractHttpError } from '../../core/format';
import { TwoFactorSetup, TwoFactorStatus } from '../../core/models';
import { ToastService } from '../../shared/toast/toast.service';

@Component({
  selector: 'app-settings-security',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="surface p-5 mb-4">
      <h2 class="font-medium mb-3">Signed-in devices</h2>
      @for (session of sessions(); track session.id) {
        <div class="flex items-center gap-3 py-2 border-b border-white/5">
          <span class="flex-1 text-sm truncate"
            >{{ session.device || 'Unknown device' }}
            {{ session.current ? '(this device)' : '' }}</span
          >
          <button type="button" class="btn btn-ghost" (click)="revokeSession(session)">
            Sign out
          </button>
        </div>
      }
    </section>
    <div class="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
      <section class="surface p-5">
        <h2 class="font-medium flex items-center gap-2 mb-4">
          <i class="pi pi-lock text-violet-300"></i>
          Change password
        </h2>

        <form (ngSubmit)="changePassword()" class="space-y-4">
          <div>
            <label class="label">Current password</label>
            <input
              class="input"
              type="password"
              name="currentPassword"
              autocomplete="current-password"
              [(ngModel)]="passwordModel.currentPassword"
              required
            />
          </div>
          <div>
            <label class="label">New password</label>
            <input
              class="input"
              type="password"
              name="newPassword"
              autocomplete="new-password"
              minlength="8"
              [(ngModel)]="passwordModel.newPassword"
              required
            />
          </div>
          <div>
            <label class="label">Confirm new password</label>
            <input
              class="input"
              type="password"
              name="confirmPassword"
              autocomplete="new-password"
              [(ngModel)]="passwordModel.confirmPassword"
              required
            />
          </div>
          @if (passwordChanged()) {
            <div
              class="text-emerald-300 text-sm bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2"
            >
              Password updated.
            </div>
          }
          @if (error()) {
            <div
              class="text-red-300 text-sm bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2"
            >
              {{ error() }}
            </div>
          }
          <button class="btn btn-primary w-full justify-center" type="submit" [disabled]="saving()">
            @if (saving()) {
              <i class="pi pi-spin pi-spinner"></i>
            } @else {
              <i class="pi pi-check"></i>
            }
            Update password
          </button>
          <p class="text-xs text-slate-500">
            Sign-in is throttled to 10 login attempts per minute per client IP (registration to
            100).
          </p>
        </form>
      </section>

      <aside class="surface p-5 h-fit">
        <h2 class="font-medium flex items-center gap-2 mb-4">
          <i class="pi pi-shield text-violet-300"></i>
          Two-factor authentication
        </h2>

        @if (twoFaRecoveryCodes(); as codes) {
          <div class="space-y-3">
            <p
              class="text-sm text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2"
            >
              Two-factor is on. Save these recovery codes somewhere safe — each works once if you
              lose your authenticator. They won't be shown again.
            </p>
            <div class="grid grid-cols-2 gap-2 font-mono text-sm">
              @for (code of codes; track code) {
                <div class="surface-muted px-3 py-2 rounded-lg text-center tracking-wider">
                  {{ code }}
                </div>
              }
            </div>
            <div class="flex gap-2">
              <button
                type="button"
                class="btn btn-ghost flex-1 justify-center"
                (click)="copyRecoveryCodes(codes)"
              >
                <i class="pi pi-copy"></i> Copy
              </button>
              <button
                type="button"
                class="btn btn-primary flex-1 justify-center"
                (click)="twoFaRecoveryCodes.set(null)"
              >
                <i class="pi pi-check"></i> Done
              </button>
            </div>
          </div>
        } @else if (twoFaSetup(); as setup) {
          <form (ngSubmit)="confirmTwoFa()" class="space-y-4">
            <p class="text-sm text-slate-400">
              Scan this with your authenticator app (Google Authenticator, Authy, 1Password…), then
              enter the 6-digit code to confirm.
            </p>
            @if (twoFaQr(); as qr) {
              <img
                [src]="qr"
                alt="Two-factor QR code"
                width="208"
                height="208"
                class="mx-auto rounded-lg bg-white p-2"
              />
            }
            <div>
              <label class="label">Or enter this secret manually</label>
              <div class="surface-muted px-3 py-2 rounded-lg font-mono text-xs break-all">
                {{ setup.secret }}
              </div>
            </div>
            <div>
              <label class="label">6-digit code</label>
              <input
                class="input tracking-[0.4em] text-center text-lg"
                name="twoFaCode"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                [(ngModel)]="twoFaCode"
              />
            </div>
            @if (twoFaError()) {
              <div
                class="text-red-300 text-sm bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2"
              >
                {{ twoFaError() }}
              </div>
            }
            <div class="flex gap-2">
              <button
                type="button"
                class="btn btn-ghost flex-1 justify-center"
                (click)="cancelTwoFaSetup()"
              >
                Cancel
              </button>
              <button
                class="btn btn-primary flex-1 justify-center"
                type="submit"
                [disabled]="twoFaBusy()"
              >
                @if (twoFaBusy()) {
                  <i class="pi pi-spin pi-spinner"></i>
                } @else {
                  <i class="pi pi-check"></i>
                }
                Confirm
              </button>
            </div>
          </form>
        } @else if (twoFa()?.enabled) {
          <div class="space-y-4">
            <p
              class="text-sm text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2 flex items-center gap-2"
            >
              <i class="pi pi-check-circle"></i>
              On — {{ twoFa()?.recoveryCodesRemaining }} recovery code(s) left
            </p>
            <form (ngSubmit)="disableTwoFa()" class="space-y-3">
              <div>
                <label class="label">Confirm your password to turn it off</label>
                <input
                  class="input"
                  type="password"
                  name="twoFaPassword"
                  autocomplete="current-password"
                  [(ngModel)]="twoFaPassword"
                />
              </div>
              @if (twoFaError()) {
                <div
                  class="text-red-300 text-sm bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2"
                >
                  {{ twoFaError() }}
                </div>
              }
              <button
                class="btn btn-danger w-full justify-center"
                type="submit"
                [disabled]="twoFaBusy()"
              >
                @if (twoFaBusy()) {
                  <i class="pi pi-spin pi-spinner"></i>
                } @else {
                  <i class="pi pi-shield"></i>
                }
                Disable
              </button>
            </form>
          </div>
        } @else {
          <div class="space-y-3">
            <p class="text-sm text-slate-400">
              Add a second step at sign-in with an authenticator app. Recommended if this instance
              is reachable from the internet.
            </p>
            @if (twoFaError()) {
              <div
                class="text-red-300 text-sm bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2"
              >
                {{ twoFaError() }}
              </div>
            }
            <button
              type="button"
              class="btn btn-primary w-full justify-center"
              (click)="startTwoFaSetup()"
              [disabled]="twoFaBusy()"
            >
              @if (twoFaBusy()) {
                <i class="pi pi-spin pi-spinner"></i>
              } @else {
                <i class="pi pi-shield"></i>
              }
              Enable two-factor
            </button>
          </div>
        }
      </aside>
    </div>
  `,
})
export class SettingsSecurityComponent {
  private auth = inject(AuthService);
  private authApi = inject(AuthApi);
  private toast = inject(ToastService);

  sessions = signal<DeviceSessionDto[]>([]);
  saving = signal(false);
  error = signal<string | null>(null);
  passwordChanged = signal(false);
  passwordModel = { currentPassword: '', newPassword: '', confirmPassword: '' };

  twoFa = signal<TwoFactorStatus | null>(null);
  twoFaSetup = signal<TwoFactorSetup | null>(null);
  twoFaQr = signal<string | null>(null);
  twoFaRecoveryCodes = signal<string[] | null>(null);
  twoFaBusy = signal(false);
  twoFaError = signal<string | null>(null);
  twoFaCode = '';
  twoFaPassword = '';

  constructor() {
    this.loadTwoFa();
    this.loadSessions();
  }

  loadSessions() {
    this.authApi
      .sessions()
      .subscribe({ next: (sessions) => this.sessions.set(sessions), error: () => {} });
  }
  revokeSession(session: DeviceSessionDto) {
    this.authApi.revokeSession(session.id).subscribe({
      next: () => {
        if (session.current) this.auth.logout(false);
        else this.loadSessions();
      },
      error: (e) => this.toast.error(extractHttpError(e, 'Could not revoke session.')),
    });
  }

  loadTwoFa() {
    this.authApi.twoFactorStatus().subscribe({
      next: (status) => this.twoFa.set(status),
      error: () => {},
    });
  }

  changePassword() {
    if (this.passwordModel.newPassword.length < 8) {
      this.error.set('New password must be at least 8 characters.');
      return;
    }
    if (this.passwordModel.newPassword !== this.passwordModel.confirmPassword) {
      this.error.set('New password confirmation does not match.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.passwordChanged.set(false);
    this.auth
      .changePassword(this.passwordModel.currentPassword, this.passwordModel.newPassword)
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.passwordModel = { currentPassword: '', newPassword: '', confirmPassword: '' };
          this.passwordChanged.set(true);
          this.toast.success('Password changed.');
        },
        error: (e) => {
          this.saving.set(false);
          this.error.set(extractHttpError(e, 'Password change failed.'));
        },
      });
  }

  startTwoFaSetup() {
    this.twoFaBusy.set(true);
    this.twoFaError.set(null);
    this.authApi.twoFactorSetup().subscribe({
      next: async (setup) => {
        this.twoFaSetup.set(setup);
        try {
          const QRCode = await import('qrcode');
          this.twoFaQr.set(await QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 208 }));
        } catch {
          this.twoFaQr.set(null);
        }
        this.twoFaBusy.set(false);
      },
      error: (e) => {
        this.twoFaBusy.set(false);
        this.twoFaError.set(extractHttpError(e, 'Could not start setup.'));
      },
    });
  }

  confirmTwoFa() {
    if (!this.twoFaCode.trim()) {
      this.twoFaError.set('Enter the 6-digit code.');
      return;
    }
    this.twoFaBusy.set(true);
    this.twoFaError.set(null);
    this.authApi
      .twoFactorEnable(this.twoFaCode.trim())
      .pipe(concatMap((result) => from(this.auth.accept(result.auth)).pipe(map(() => result))))
      .subscribe({
        next: (result) => {
          this.twoFaBusy.set(false);
          this.twoFaSetup.set(null);
          this.twoFaQr.set(null);
          this.twoFaCode = '';
          this.twoFaRecoveryCodes.set(result.recoveryCodes);
          this.toast.success('Two-factor authentication enabled.');
          this.loadTwoFa();
        },
        error: (e) => {
          this.twoFaBusy.set(false);
          this.twoFaError.set(extractHttpError(e, 'That code did not match.'));
        },
      });
  }

  cancelTwoFaSetup() {
    this.twoFaSetup.set(null);
    this.twoFaQr.set(null);
    this.twoFaCode = '';
    this.twoFaError.set(null);
  }

  disableTwoFa() {
    if (!this.twoFaPassword) {
      this.twoFaError.set('Enter your password to confirm.');
      return;
    }
    this.twoFaBusy.set(true);
    this.twoFaError.set(null);
    this.authApi
      .twoFactorDisable(this.twoFaPassword)
      .pipe(concatMap((status) => from(this.auth.accept(status.auth)).pipe(map(() => status))))
      .subscribe({
        next: (status) => {
          this.twoFaBusy.set(false);
          this.twoFaPassword = '';
          this.twoFa.set(status);
          this.toast.success('Two-factor authentication disabled.');
        },
        error: (e) => {
          this.twoFaBusy.set(false);
          this.twoFaError.set(extractHttpError(e, 'Could not disable.'));
        },
      });
  }

  copyRecoveryCodes(codes: string[]) {
    navigator.clipboard?.writeText(codes.join('\n')).then(
      () => this.toast.success('Recovery codes copied.'),
      () => this.toast.error('Could not copy to clipboard.'),
    );
  }
}
