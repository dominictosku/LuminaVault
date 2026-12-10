import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SERVER_URL_STORAGE_KEY, setConfiguredServerUrl } from '../../core/api-base';
import { SettingsApi } from '../../core/data-access/settings-api';
import { DesktopNotificationService } from '../../core/desktop-notification.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/toast/toast.service';
import { SettingsComponent } from './settings';
import { SettingsCategoriesComponent } from './settings-categories';
import { SettingsConnectionComponent } from './settings-connection';

describe('SettingsComponent & tab panels', () => {
  let toastSuccess: ReturnType<typeof vi.fn>;
  let toastInfo: ReturnType<typeof vi.fn>;
  let sendNotificationSpy: ReturnType<typeof vi.fn>;
  let requestPermissionSpy: ReturnType<typeof vi.fn>;

  function createConnection() {
    toastSuccess = vi.fn();
    toastInfo = vi.fn();
    sendNotificationSpy = vi.fn().mockResolvedValue(true);
    requestPermissionSpy = vi.fn().mockResolvedValue(true);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ToastService,
          useValue: { success: toastSuccess, info: toastInfo, warning: vi.fn(), error: vi.fn() },
        },
        {
          provide: DesktopNotificationService,
          useValue: {
            isSupported: () => true,
            isPermissionGranted: vi.fn().mockResolvedValue(true),
            requestPermission: requestPermissionSpy,
            send: sendNotificationSpy,
          },
        },
      ],
    });

    return TestBed.runInInjectionContext(() => new SettingsConnectionComponent());
  }

  beforeEach(() => {
    localStorage.clear();
    setConfiguredServerUrl('');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ hasUser: true }), { status: 200 })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('switches tabs in SettingsComponent shell and updates title', () => {
    const shell = new SettingsComponent();
    shell.setTab('connection');

    expect(shell.tab()).toBe('connection');
    expect(shell.title()).toBe('Server & Sync Connection');

    shell.setTab('rates');
    expect(shell.title()).toBe('Exchange rates');
  });

  it('saves server URL to localStorage, updates reactive displayServerUrl, and displays success toast', () => {
    const component = createConnection();
    component.serverUrlInput.set('https://nas.internal:5256');
    component.saveServer();

    expect(localStorage.getItem(SERVER_URL_STORAGE_KEY)).toBe('https://nas.internal:5256');
    expect(component.displayServerUrl()).toBe('https://nas.internal:5256');
    expect(toastSuccess).toHaveBeenCalledWith('Server connection URL updated.');
  });

  it('resets server URL override and notifies user', () => {
    localStorage.setItem(SERVER_URL_STORAGE_KEY, 'https://old.url');
    const component = createConnection();

    component.resetServer();

    expect(localStorage.getItem(SERVER_URL_STORAGE_KEY)).toBeNull();
    expect(component.serverUrlInput()).toBe('');
    expect(toastInfo).toHaveBeenCalledWith('Server URL reset to default.');
  });

  it('requests notification permission and updates status', async () => {
    const component = createConnection();
    await component.requestNotificationPermission();

    expect(requestPermissionSpy).toHaveBeenCalled();
    expect(component.notificationPermission()).toBe(true);
    expect(toastSuccess).toHaveBeenCalledWith('Desktop notification permission granted.');
  });

  it('sends test desktop notification', async () => {
    const component = createConnection();
    await component.sendTestNotification();

    expect(sendNotificationSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'LuminaVault Test',
      }),
    );
    expect(toastSuccess).toHaveBeenCalledWith('Test notification sent.');
  });

  it('surfaces backend error message when category deletion fails', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SettingsApi,
          useValue: {
            listAssetCategories: () => of([]),
            listFinanceCategories: () => of([]),
            deleteAssetCategory: () =>
              throwError(() => ({ error: { error: 'Category is protected.' } })),
          },
        },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn().mockResolvedValue(true) } },
        { provide: ToastService, useValue: { success: vi.fn(), info: vi.fn(), error: vi.fn() } },
      ],
    });

    const fixture = TestBed.createComponent(SettingsCategoriesComponent);
    fixture.componentRef.setInput('kind', 'assets');
    fixture.detectChanges();

    fixture.componentInstance.editingId.set(7);
    await fixture.componentInstance.remove();

    expect(fixture.componentInstance.error()).toBe('Category is protected.');
  });
});
