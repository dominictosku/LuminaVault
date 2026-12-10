import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, expand, reduce, tap } from 'rxjs';
import { resolveApiUrl } from '../api-base';
import { ReferenceCacheBus } from '../stores/reference-cache-bus';
import {
  Container,
  DocumentAttachment,
  Furniture,
  House,
  Item,
  ItemInput,
  ItemPage,
  ItemPhoto,
  Room,
  StatsSummary,
} from '../models';

export interface ItemQuery {
  q?: string;
  furnitureId?: number;
  containerId?: number;
  roomId?: number;
  needsBatteryCharge?: boolean;
  cursor?: string | null;
  pageSize?: number;
}

@Injectable({ providedIn: 'root' })
export class InventoryApi {
  private http = inject(HttpClient);
  private cache = inject(ReferenceCacheBus);

  listHouses() {
    return this.http.get<House[]>('/api/houses');
  }

  createHouse(name: string, description?: string) {
    return this.http
      .post<House>('/api/houses', { name, description })
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  updateHouse(id: number, name: string, description?: string) {
    return this.http
      .put<House>(`/api/houses/${id}`, { name, description })
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  deleteHouse(id: number) {
    return this.http
      .delete<void>(`/api/houses/${id}`)
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  listRooms(houseId: number) {
    return this.http.get<Room[]>(`/api/houses/${houseId}/rooms`);
  }

  createRoom(houseId: number, room: Omit<Room, 'id' | 'houseId'>) {
    return this.http
      .post<Room>(`/api/houses/${houseId}/rooms`, room)
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  updateRoom(id: number, room: Omit<Room, 'id' | 'houseId'>) {
    return this.http
      .put<Room>(`/api/rooms/${id}`, room)
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  deleteRoom(id: number) {
    return this.http
      .delete<void>(`/api/rooms/${id}`)
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  listFurniture(roomId: number) {
    return this.http.get<Furniture[]>(`/api/rooms/${roomId}/furniture`);
  }

  createFurniture(
    roomId: number,
    furniture: Omit<Furniture, 'id' | 'roomId' | 'itemCount' | 'containerCount'>,
  ) {
    return this.http
      .post<Furniture>(`/api/rooms/${roomId}/furniture`, furniture)
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  updateFurniture(
    id: number,
    furniture: Omit<Furniture, 'id' | 'roomId' | 'itemCount' | 'containerCount'>,
  ) {
    return this.http
      .put<Furniture>(`/api/furniture/${id}`, furniture)
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  deleteFurniture(id: number) {
    return this.http
      .delete<void>(`/api/furniture/${id}`)
      .pipe(tap(() => this.cache.invalidate('inventory-tree')));
  }

  listContainers(furnitureId: number) {
    return this.http.get<Container[]>(`/api/furniture/${furnitureId}/containers`);
  }

  createContainer(furnitureId: number, name: string, description?: string) {
    return this.http.post<Container>(`/api/furniture/${furnitureId}/containers`, {
      name,
      description,
    });
  }

  updateContainer(id: number, name: string, description?: string) {
    return this.http.put<Container>(`/api/containers/${id}`, { name, description });
  }

  deleteContainer(id: number) {
    return this.http.delete<void>(`/api/containers/${id}`);
  }

  listItems(opts: ItemQuery = {}) {
    let params = new HttpParams();
    if (opts.q) params = params.set('q', opts.q);
    if (opts.furnitureId) params = params.set('furnitureId', opts.furnitureId);
    if (opts.containerId) params = params.set('containerId', opts.containerId);
    if (opts.roomId) params = params.set('roomId', opts.roomId);
    if (opts.needsBatteryCharge != null)
      params = params.set('needsBatteryCharge', opts.needsBatteryCharge);
    if (opts.cursor) params = params.set('cursor', opts.cursor);
    if (opts.pageSize) params = params.set('pageSize', opts.pageSize);
    return this.http.get<ItemPage>('/api/items', { params });
  }

  /// Pages through every matching item by following the cursor. The 3D planner needs
  /// the complete set to place things in the scene, so it pages here instead of taking
  /// the first page. Uses the server's max page size to minimise round trips.
  listAllItems(opts: ItemQuery = {}): Observable<Item[]> {
    const pageSize = 500;
    return this.listItems({ ...opts, pageSize }).pipe(
      expand((page) =>
        page.nextCursor ? this.listItems({ ...opts, pageSize, cursor: page.nextCursor }) : EMPTY,
      ),
      reduce((all, page) => all.concat(page.items), [] as Item[]),
    );
  }

  getItem(id: number) {
    return this.http.get<Item>(`/api/items/${id}`);
  }

  createItem(input: ItemInput) {
    return this.http.post<Item>('/api/items', input);
  }

  updateItem(id: number, input: ItemInput) {
    return this.http.put<Item>(`/api/items/${id}`, input);
  }

  deleteItem(id: number) {
    return this.http.delete<void>(`/api/items/${id}`);
  }

  chargeItem(id: number) {
    return this.http.post<Item>(`/api/items/${id}/charge`, {});
  }

  uploadItemPhoto(itemId: number, file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<ItemPhoto>(`/api/items/${itemId}/photos`, fd);
  }

  deletePhoto(id: number) {
    return this.http.delete<void>(`/api/photos/${id}`);
  }

  uploadItemModel(itemId: number, file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<{ modelUrl: string }>(`/api/items/${itemId}/model`, fd);
  }

  deleteItemModel(itemId: number) {
    return this.http.delete<void>(`/api/items/${itemId}/model`);
  }

  uploadItemAttachment(itemId: number, file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<DocumentAttachment>(`/api/items/${itemId}/attachments`, fd);
  }

  stats() {
    return this.http.get<StatsSummary>('/api/items/stats/summary');
  }

  modelUrl(item: { modelUrl?: string | null }) {
    return item.modelUrl ? resolveApiUrl(item.modelUrl) : null;
  }

  photoUrl(photo: ItemPhoto) {
    return resolveApiUrl(photo.url);
  }
}
