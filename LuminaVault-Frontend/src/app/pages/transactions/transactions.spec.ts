import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccountsApi } from '../../core/data-access/accounts-api';
import { SettingsApi } from '../../core/data-access/settings-api';
import { TransactionsApi } from '../../core/data-access/transactions-api';
import { FinanceAccount } from '../../core/models';
import { ReceiptOcr } from '../../core/receipt-ocr.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { FilterPresetsService } from '../../shared/filters/filter-presets.service';
import { FilterStateController } from '../../shared/filters/filter-state.controller';
import { ToastService } from '../../shared/toast/toast.service';
import { TransactionsComponent } from './transactions';

describe('TransactionsComponent zoneless signal reactivity', () => {
  const checking: FinanceAccount = {
    id: 1,
    name: 'Main Bank',
    institution: null,
    type: 'Checking',
    currency: 'CHF',
    startingBalance: 1000,
    balance: 1000,
    color: '#14b8a6',
    notes: null,
    isArchived: false,
    createdAt: '2026-01-01',
  };
  const broker: FinanceAccount = {
    id: 2,
    name: 'Broker USD',
    institution: null,
    type: 'Investment',
    currency: 'USD',
    startingBalance: 5000,
    balance: 5000,
    color: '#818cf8',
    notes: null,
    isArchived: false,
    createdAt: '2026-01-01',
  };

  function create() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        FilterStateController,
        { provide: FilterPresetsService, useValue: { load: () => [], save: vi.fn() } },
        { provide: AccountsApi, useValue: { listFinanceAccounts: () => of([checking, broker]) } },
        {
          provide: TransactionsApi,
          useValue: {
            listFinanceTransactions: () => of({ items: [], nextCursor: null }),
            createFinanceTransaction: vi.fn().mockReturnValue(of({})),
            updateFinanceTransaction: vi.fn().mockReturnValue(of({})),
            deleteFinanceTransaction: vi.fn().mockReturnValue(of(void 0)),
          },
        },
        {
          provide: SettingsApi,
          useValue: {
            listFinanceCategories: () => of([{ id: 1, name: 'Food', color: '#fff', sortOrder: 0 }]),
          },
        },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn().mockResolvedValue(true) } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } },
        { provide: ReceiptOcr, useValue: { recognize: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of(convertToParamMap({})),
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
        },
      ],
    });
    return TestBed.runInInjectionContext(() => new TransactionsComponent());
  }

  it('reactively updates availableKinds and formCurrency when switching to an investment account', () => {
    const component = create();
    expect(component.formAccountId()).toBe(1);
    expect(component.formCurrency()).toBe('CHF');
    expect(component.availableKinds()).not.toContain('Buy');

    component.onAccountChange(2);
    expect(component.formCurrency()).toBe('USD');
    expect(component.availableKinds()).toContain('Buy');
    expect(component.availableKinds()).toContain('Sell');
  });

  it('reactively recomputes splitsTotal, splitsRemaining, and splitsBalanced on immutable split edits', () => {
    const component = create();
    component.onAmountChange(100);
    expect(component.canSplit()).toBe(true);

    component.addSplit();
    expect(component.splits().length).toBe(1);
    expect(component.splitsTotal()).toBe(100);
    expect(component.splitsBalanced()).toBe(true);

    component.updateSplitAmount(0, 60);
    expect(component.splitsTotal()).toBe(60);
    expect(component.splitsRemaining()).toBe(40);
    expect(component.splitsBalanced()).toBe(false);

    component.addSplit();
    expect(component.splitsTotal()).toBe(100);
    expect(component.splitsBalanced()).toBe(true);

    component.onKindChange('Transfer');
    expect(component.canSplit()).toBe(false);
    expect(component.splits()).toEqual([]);
  });
});
