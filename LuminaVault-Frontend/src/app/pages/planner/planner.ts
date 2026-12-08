import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy,
  computed, inject, signal, viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin, of, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { InventoryApi } from '../../core/data-access/inventory-api';
import { Furniture, Item, Room } from '../../core/models';
import { ProtectedMediaSrcDirective } from '../../shared/protected-media-src.directive';
import { ToastService } from '../../shared/toast/toast.service';
import { PlannerScene, PlannerState } from './scene';

@Component({
  selector: 'app-planner',
  imports: [RouterLink, ProtectedMediaSrcDirective],
  templateUrl: './planner.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlannerComponent implements AfterViewInit, OnDestroy {
  protected api = inject(InventoryApi);
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(ToastService);

  private host = viewChild.required<ElementRef<HTMLDivElement>>('host');

  rooms = signal<Room[]>([]);
  furniture = signal<Furniture[]>([]);
  items = signal<Item[]>([]);
  state = signal<PlannerState>({ mode: 'overview' });
  hovered = signal<Item | null>(null);

  private itemCountByRoom = computed(() => {
    const counts = new Map<number, number>();
    for (const item of this.items()) {
      if (item.roomId != null) counts.set(item.roomId, (counts.get(item.roomId) ?? 0) + 1);
    }
    return counts;
  });

  furnitureInRoom = computed(() => {
    const roomId = this.state().room?.id;
    return roomId == null ? [] : this.furniture().filter(f => f.roomId === roomId);
  });

  looseItemsInRoom = computed(() => {
    const roomId = this.state().room?.id;
    return roomId == null ? [] : this.items().filter(i => i.furnitureId == null && i.roomId === roomId);
  });

  itemsInFurniture = computed(() => {
    const fid = this.state().furniture?.id;
    return fid == null ? [] : this.items().filter(i => i.furnitureId === fid);
  });

  private engine: PlannerScene | null = null;

  ngAfterViewInit(): void {
    this.engine = new PlannerScene(this.host().nativeElement, {
      onSelectRoom: (r) => this.goRoom(r),
      onSelectFurniture: (f) => this.goFurniture(f),
      onSelectItem: (i) => this.openItem(i),
      onHoverItem: (i) => this.hovered.set(i),
      onMoveFurniture: (f, x, z) => this.persistFurniturePosition(f, x, z),
      authToken: () => this.auth.token(),
    });
    this.refresh();
  }

  ngOnDestroy(): void { this.engine?.dispose(); }

  refresh() {
    this.api.listHouses().pipe(
      switchMap(houses => {
        if (!houses.length) return of({ rooms: [] as Room[], furniture: [] as Furniture[], items: [] as Item[] });
        return forkJoin(houses.map(h => this.api.listRooms(h.id))).pipe(
          switchMap(roomLists => {
            const rooms = roomLists.flat();
            const furn$ = rooms.length ? forkJoin(rooms.map(r => this.api.listFurniture(r.id))) : of([] as Furniture[][]);
            return forkJoin([furn$, this.api.listAllItems()]).pipe(
              switchMap(([fLists, items]) => of({ rooms, furniture: (fLists as Furniture[][]).flat(), items })),
            );
          }),
        );
      }),
    ).subscribe({
      next: d => {
        this.rooms.set(d.rooms);
        this.furniture.set(d.furniture);
        this.items.set(d.items);
        this.engine?.setData(d.rooms, d.furniture, d.items);
      },
      error: () => this.toast.error('Could not load 3D planner data.'),
    });
  }

  countInRoom(roomId: number) { return this.itemCountByRoom().get(roomId) ?? 0; }

  goOverview() {
    this.state.set({ mode: 'overview' });
    this.engine?.setMode(this.state());
  }
  goRoom(r: Room) {
    this.state.set({ mode: 'room', room: r });
    this.engine?.setMode(this.state());
  }
  goFurniture(f: Furniture) {
    const r = this.rooms().find(rr => rr.id === f.roomId);
    this.state.set({ mode: 'furniture', furniture: f, room: r });
    this.engine?.setMode(this.state());
  }
  openItem(i: Item) { this.router.navigate(['/items', i.id]); }

  private persistFurniturePosition(f: Furniture, x: number, z: number) {
    this.api.updateFurniture(f.id, {
      name: f.name, kind: f.kind,
      x, y: f.y, z,
      width: f.width, depth: f.depth, height: f.height,
      rotationY: f.rotationY,
    }).subscribe({
      error: () => this.toast.error('Could not save furniture position.'),
    });
  }
}
