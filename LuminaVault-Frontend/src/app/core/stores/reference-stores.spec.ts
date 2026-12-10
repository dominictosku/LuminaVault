import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccountsApi } from '../data-access/accounts-api';
import { InventoryApi } from '../data-access/inventory-api';
import { SettingsApi } from '../data-access/settings-api';
import { FinanceReferenceStore } from './finance-reference.store';
import { InventoryTreeStore } from './inventory-tree.store';
import { ReferenceCacheBus } from './reference-cache-bus';

describe('Reference signal stores', () => {
  it('caches finance accounts and refetches after bus invalidation', () => {
    const listAccounts = vi.fn(() => of([{ id: 1, name: 'Main' } as any]));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountsApi, useValue: { listFinanceAccounts: listAccounts } },
        {
          provide: SettingsApi,
          useValue: {
            listFinanceCategories: () => of([]),
            listFinanceCategoryRules: () => of([]),
            listExchangeRates: () => of([]),
          },
        },
      ],
    });

    const store = TestBed.inject(FinanceReferenceStore);
    const bus = TestBed.inject(ReferenceCacheBus);

    store.loadAccounts().subscribe();
    store.loadAccounts().subscribe();
    expect(listAccounts).toHaveBeenCalledTimes(1);
    expect(store.accounts().length).toBe(1);

    bus.invalidate('accounts');
    store.loadAccounts().subscribe();
    expect(listAccounts).toHaveBeenCalledTimes(2);

    bus.invalidate('all');
    expect(store.accounts()).toEqual([]);
  });

  it('caches inventory house/room/furniture tree and invalidates on inventory-tree event', () => {
    const listHouses = vi.fn(() => of([{ id: 1, name: 'Home', description: null }]));
    const listRooms = vi.fn(() =>
      of([
        {
          id: 10,
          houseId: 1,
          name: 'Office',
          color: '#fff',
          x: 0,
          z: 0,
          width: 4,
          depth: 4,
          height: 2.6,
        },
      ]),
    );
    const listFurniture = vi.fn(() =>
      of([
        {
          id: 100,
          roomId: 10,
          name: 'Desk',
          kind: 'Desk',
          x: 0,
          y: 0,
          z: 0,
          width: 1,
          depth: 1,
          height: 1,
          rotationY: 0,
          itemCount: 0,
          containerCount: 0,
        },
      ]),
    );

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: InventoryApi, useValue: { listHouses, listRooms, listFurniture } },
        { provide: SettingsApi, useValue: { listAssetCategories: () => of([]) } },
      ],
    });

    const store = TestBed.inject(InventoryTreeStore);
    const bus = TestBed.inject(ReferenceCacheBus);

    store.loadTree().subscribe();
    store.loadTree().subscribe();
    expect(listHouses).toHaveBeenCalledTimes(1);
    expect(store.rooms().length).toBe(1);
    expect(store.furniture().length).toBe(1);

    bus.invalidate('inventory-tree');
    store.loadTree().subscribe();
    expect(listHouses).toHaveBeenCalledTimes(2);
  });
});
