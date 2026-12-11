import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DesktopService } from '../../core/desktop.service';
import { isInsecureRemoteServer } from '../../core/api-base';

@Component({
  selector: 'app-desktop-control',
  imports: [FormsModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="surface p-6 space-y-5 max-w-3xl mx-auto" aria-label="Desktop vault and updates">
      <h1 class="text-xl font-semibold">Vault connection</h1>
      <p class="text-sm text-slate-400">
        Keep a vault on this computer, or connect to your own server. Each vault has its own account
        and data.
      </p>
      @if (desktop.error() || desktop.connection()?.error; as error) {
        <p role="alert" class="text-red-300">{{ error }}</p>
      }
      <fieldset [disabled]="desktop.busy()" class="space-y-4">
        <div class="flex flex-wrap gap-3 items-center">
          <button class="btn btn-primary" (click)="connectLocal()">Open local vault</button>
          @if (desktop.connection()?.mode === 'local') {
            <span class="text-sm">Current: local vault</span>
          }
        </div>
        <label class="label" for="desktop-remote-url">Remote server address</label>
        <input
          id="desktop-remote-url"
          class="input"
          type="url"
          placeholder="https://vault.example.com"
          [(ngModel)]="remoteUrl"
        />
        <button class="btn btn-ghost" [disabled]="!remoteUrl.trim()" (click)="connectRemote()">
          Connect to server
        </button>
        @if (desktop.connection()?.mode === 'remote') {
          <p class="text-sm break-all">Connected to {{ desktop.connection()?.baseUrl }}</p>
        }
        @if (desktop.connection()?.mode === 'local') {
          <p class="text-xs text-slate-400 break-all">
            Data and logs: {{ desktop.connection()?.dataDirectory }}
          </p>
          @if (desktop.connection()?.status === 'failed') {
            <p class="text-sm">
              Retry after resolving the reported problem, or restore a recovery snapshot. A vault
              from a newer release needs a compatible app.
            </p>
            <button class="btn btn-ghost" (click)="desktop.recover()">Retry startup</button>
          }
          @if (desktop.connection()?.snapshots?.length) {
            <details>
              <summary class="cursor-pointer">Recovery snapshots</summary>
              <p class="text-sm text-amber-300 my-3">
                Restoring replaces the current vault, including changes made since the snapshot.
                Keep a password-encrypted export for recovery on another computer.
              </p>
              @for (snapshot of desktop.connection()?.snapshots; track snapshot.name) {
                <div class="flex gap-3 items-center my-2">
                  <span>{{ snapshot.createdAt * 1000 | date: 'medium' }}</span>
                  <button class="btn btn-ghost" (click)="restore(snapshot.name)">
                    Restore this snapshot
                  </button>
                </div>
              }
            </details>
          }
        }
        <hr class="border-white/10" />
        <h2 class="font-medium">Desktop updates</h2>
        @if (!desktop.connection()?.updateConfigured) {
          <p class="text-sm text-slate-400">
            Updates are not configured for this build. Install a newer release from your publisher
            when available.
          </p>
        } @else if (!desktop.connection()?.selfUpdateSupported) {
          <p class="text-sm text-slate-400">
            Use your package manager to update this installation. The AppImage edition supports
            updates here.
          </p>
        } @else {
          <label class="flex gap-2 items-center"
            ><input
              type="checkbox"
              [ngModel]="desktop.connection()?.autoCheck"
              (ngModelChange)="desktop.preferences($event)"
            />
            Check for updates when the app starts</label
          >
          <button class="btn btn-ghost" (click)="desktop.checkUpdate()">Check for updates</button>
          @if (desktop.update(); as update) {
            @if (update.available) {
              <p>Version {{ update.version }} is available.</p>
              <p class="whitespace-pre-wrap text-sm">{{ update.notes }}</p>
              <button class="btn btn-primary" (click)="install()">Install and restart</button>
            } @else {
              <p>You are up to date.</p>
            }
          }
        }
      </fieldset>
      @if (desktop.busy()) {
        <p role="status">{{ desktop.installing() ? 'Preparing update…' : 'Working…' }}</p>
      }
    </section>
  `,
})
export class DesktopControlComponent {
  readonly desktop = inject(DesktopService);
  remoteUrl =
    this.desktop.connection()?.mode === 'remote' ? (this.desktop.connection()?.baseUrl ?? '') : '';
  connectLocal(): void {
    if (this.confirmSwitch()) void this.desktop.connect('local');
  }
  connectRemote(): void {
    if (
      isInsecureRemoteServer(this.remoteUrl) &&
      !window.confirm(
        'This server uses unencrypted HTTP. Your password and vault data can be intercepted. Connect anyway?',
      )
    )
      return;
    if (this.confirmSwitch()) void this.desktop.connect('remote', this.remoteUrl);
  }
  private confirmSwitch(): boolean {
    return (
      this.desktop.connection()?.status !== 'ready' ||
      window.confirm('Switch vaults? Save any unfinished work first. The app will reload.')
    );
  }
  restore(name: string): void {
    if (
      window.prompt(
        'This replaces the current vault with this snapshot and signs you out. Changes after the snapshot will be lost. Type RESTORE to continue.',
      ) === 'RESTORE'
    )
      void this.desktop.recover(name);
  }
  install(): void {
    if (
      window.confirm(
        'Save unfinished work before continuing. LuminaVault will download and verify the update, create a recovery snapshot of your local vault, then restart. Continue?',
      )
    )
      void this.desktop.install();
  }
}
