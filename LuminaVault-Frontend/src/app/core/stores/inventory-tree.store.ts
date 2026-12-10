import { Injectable, inject, signal } from '@angular/core';
import { Observable, finalize, forkJoin, map, of, shareReplay, switchMap, tap } from 'rxjs';
import { InventoryApi } from '../data-access/inventory-api';
import { SettingsApi } from '../data-access/settings-api';
import { AssetCategory, Furniture, House, Room } from '../models';
import { ReferenceCacheBus } from './reference-cache-bus';

export interface InventoryTree {
  houses: House[];
  rooms: Room[];
  furniture: Furniture[];
}

/**
 * Shared signal store for home-inventory hierarchy (houses → rooms → furniture)
 * and asset categories. Collapses repeated multi-step waterfalls across `planner`,
 * `item-form`, and `rooms` and invalidates automatically on hierarchy writes.
 */
@Injectable({ providedIn: 'root' })
export class InventoryTreeStore {
  private inventoryApi = inject(InventoryApi);
  private settingsApi = inject(SettingsApi);
  private bus = inject(ReferenceCacheBus);

  readonly houses = signal<House[]>([]);
  readonly rooms = signal<Room[]>([]);
  readonly furniture = signal<Furniture[]>([]);
  readonly assetCategories = signal<AssetCategory[]>([]);

  private treeLoaded = false;
  private treeInFlight: Observable<InventoryTree> | null = null;
  private categoriesLoaded = false;
  private categoriesInFlight: Observable<AssetCategory[]> | null = null;

  constructor() {
    this.bus.invalidated$.subscribe((domain) => {
      if (domain === 'all') {
        this.clear();
      } else if (domain === 'inventory-tree') {
        this.invalidateTree();
      } else if (domain === 'asset-categories') {
        this.invalidateAssetCategories();
      }
    });
  }

  loadTree(force = false): Observable<InventoryTree> {
    if (!force && this.treeLoaded) {
      return of({ houses: this.houses(), rooms: this.rooms(), furniture: this.furniture() });
    }
    if (!force && this.treeInFlight) return this.treeInFlight;

    const req$ = this.inventoryApi.listHouses().pipe(
      switchMap((houses) => {
        if (!houses.length) {
          return of<InventoryTree>({ houses: [], rooms: [], furniture: [] });
        }
        return forkJoin(houses.map((h) => this.inventoryApi.listRooms(h.id))).pipe(
          map((roomArrays) => roomArrays.flat()),
          switchMap((rooms) => {
            if (!rooms.length) {
              return of<InventoryTree>({ houses, rooms: [], furniture: [] });
            }
            return forkJoin(rooms.map((r) => this.inventoryApi.listFurniture(r.id))).pipe(
              map((furnArrays) => ({ houses, rooms, furniture: furnArrays.flat() })),
            );
          }),
        );
      }),
      tap((tree) => {
        this.houses.set(tree.houses);
        this.rooms.set(tree.rooms);
        this.furniture.set(tree.furniture);
        this.treeLoaded = true;
      }),
      finalize(() => {
        this.treeInFlight = null;
      }),
      shareReplay(1),
    );
    this.treeInFlight = req$;
    return req$;
  }

  loadAssetCategories(force = false): Observable<AssetCategory[]> {
    if (!force && this.categoriesLoaded) return of(this.assetCategories());
    if (!force && this.categoriesInFlight) return this.categoriesInFlight;

    const req$ = this.settingsApi.listAssetCategories().pipe(
      tap((rows) => {
        this.assetCategories.set(rows);
        this.categoriesLoaded = true;
      }),
      finalize(() => {
        this.categoriesInFlight = null;
      }),
      shareReplay(1),
    );
    this.categoriesInFlight = req$;
    return req$;
  }

  invalidateTree() {
    this.treeLoaded = false;
    this.treeInFlight = null;
  }

  invalidateAssetCategories() {
    this.categoriesLoaded = false;
    this.categoriesInFlight = null;
  }

  clear() {
    this.invalidateTree();
    this.invalidateAssetCategories();
    this.houses.set([]);
    this.rooms.set([]);
    this.furniture.set([]);
    this.assetCategories.set([]);
  }
}
