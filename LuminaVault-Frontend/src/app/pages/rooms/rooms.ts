import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { EMPTY, Subject, catchError, switchMap } from 'rxjs';
import { InventoryApi } from '../../core/data-access/inventory-api';
import { InventoryTreeStore } from '../../core/stores/inventory-tree.store';
import { extractHttpError } from '../../core/format';
import {
  Container,
  FURNITURE_KINDS,
  Furniture,
  FurnitureKind,
  House,
  Room,
} from '../../core/models';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/toast/toast.service';

@Component({
  selector: 'app-rooms',
  imports: [FormsModule],
  templateUrl: './rooms.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoomsComponent {
  private api = inject(InventoryApi);
  private treeStore = inject(InventoryTreeStore);
  private confirmDialog = inject(ConfirmDialogService);
  private toast = inject(ToastService);
  private roomSelection = new Subject<Room>();

  kinds = FURNITURE_KINDS;
  house = signal<House | null>(null);
  rooms = signal<Room[]>([]);
  furniture = signal<Furniture[]>([]);
  containers = signal<Container[]>([]);
  selectedRoom = signal<Room | null>(null);
  selectedFurniture = signal<Furniture | null>(null);
  saving = signal(false);

  newHouseName = '';
  newRoomName = '';
  newRoomColor = '#7c3aed';
  newFurniture = { name: '', kind: 'Cabinet' as FurnitureKind };
  newContainerName = '';
  renamingFurniture = signal(false);
  editFurnitureName = '';

  constructor() {
    this.roomSelection
      .pipe(
        switchMap((room) =>
          this.api.listFurniture(room.id).pipe(
            catchError(() => {
              this.toast.error('Could not load furniture.');
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((f) => this.furniture.set(f));
    this.refresh();
  }

  refresh() {
    this.treeStore.loadTree().subscribe({
      next: (tree) => {
        const h = tree.houses[0] ?? null;
        this.house.set(h);
        this.rooms.set(h ? tree.rooms.filter((r) => r.houseId === h.id) : []);
      },
      error: () => this.toast.error('Could not load rooms.'),
    });
  }

  createHouse() {
    const name = this.newHouseName.trim();
    if (!name || this.saving()) return;
    this.saving.set(true);
    this.api.createHouse(name).subscribe({
      next: () => {
        this.saving.set(false);
        this.newHouseName = '';
        this.toast.success('House created.');
        this.refresh();
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(extractHttpError(e, 'Could not create house.'));
      },
    });
  }

  selectRoom(r: Room) {
    this.selectedRoom.set(r);
    this.selectedFurniture.set(null);
    this.containers.set([]);
    this.roomSelection.next(r);
  }

  async deleteRoom() {
    const r = this.selectedRoom();
    if (!r) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Delete room?',
      message: `Delete "${r.name}" and all its furniture?`,
      detail: 'Containers inside that furniture are removed too.',
      confirmText: 'Delete',
    });
    if (!confirmed) return;
    this.api.deleteRoom(r.id).subscribe({
      next: () => {
        this.toast.success('Room deleted.');
        this.selectedRoom.set(null);
        this.refresh();
      },
      error: (e) => this.toast.error(extractHttpError(e, 'Could not delete room.')),
    });
  }

  createRoom() {
    const name = this.newRoomName.trim();
    if (!this.house() || !name || this.saving()) return;
    this.saving.set(true);
    const placement = this.suggestRoomPlacement();
    this.api
      .createRoom(this.house()!.id, {
        name,
        color: this.newRoomColor,
        ...placement,
        height: 2.6,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.newRoomName = '';
          this.toast.success('Room created.');
          this.api.listRooms(this.house()!.id).subscribe((r) => this.rooms.set(r));
        },
        error: (e) => {
          this.saving.set(false);
          this.toast.error(extractHttpError(e, 'Could not create room.'));
        },
      });
  }

  private suggestRoomPlacement() {
    const rs = this.rooms();
    if (!rs.length) return { x: 0, z: 0, width: 4, depth: 4 };
    const right = Math.max(...rs.map((r) => r.x + r.width));
    return { x: right + 0.5, z: 0, width: 4, depth: 4 };
  }

  selectFurniture(f: Furniture) {
    this.selectedFurniture.set(f);
    this.renamingFurniture.set(false);
    this.api.listContainers(f.id).subscribe({
      next: (c) => this.containers.set(c),
      error: () => this.toast.error('Could not load containers.'),
    });
  }

  async deleteFurniture(id: number, event: Event) {
    event.stopPropagation();
    const confirmed = await this.confirmDialog.confirm({
      title: 'Delete furniture?',
      message: 'Delete this furniture and all its containers?',
      confirmText: 'Delete',
    });
    if (!confirmed) return;
    this.api.deleteFurniture(id).subscribe({
      next: () => {
        this.toast.success('Furniture deleted.');
        if (this.selectedFurniture()?.id === id) {
          this.selectedFurniture.set(null);
          this.containers.set([]);
        }
        const r = this.selectedRoom();
        if (r) this.api.listFurniture(r.id).subscribe((f) => this.furniture.set(f));
      },
      error: (e) => this.toast.error(extractHttpError(e, 'Could not delete furniture.')),
    });
  }

  startRename() {
    this.editFurnitureName = this.selectedFurniture()!.name;
    this.renamingFurniture.set(true);
  }

  saveRename() {
    const f = this.selectedFurniture();
    const name = this.editFurnitureName.trim();
    if (!f || !name || this.saving()) return;
    this.saving.set(true);
    this.api.updateFurniture(f.id, { ...f, name }).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.renamingFurniture.set(false);
        this.toast.success('Furniture renamed.');
        const r = this.selectedRoom();
        if (r)
          this.api.listFurniture(r.id).subscribe((list) => {
            this.furniture.set(list);
            this.selectedFurniture.set(list.find((x) => x.id === updated.id) ?? null);
          });
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(extractHttpError(e, 'Could not rename furniture.'));
      },
    });
  }

  addFurniture() {
    const r = this.selectedRoom();
    const name = this.newFurniture.name.trim();
    if (!r || !name || this.saving()) return;
    this.saving.set(true);
    this.api
      .createFurniture(r.id, {
        name,
        kind: this.newFurniture.kind,
        x: r.width / 2 - 0.4,
        y: 0,
        z: r.depth / 2 - 0.25,
        width: 0.8,
        depth: 0.5,
        height: 1.2,
        rotationY: 0,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.newFurniture.name = '';
          this.toast.success('Furniture added.');
          this.api.listFurniture(r.id).subscribe((f) => this.furniture.set(f));
        },
        error: (e) => {
          this.saving.set(false);
          this.toast.error(extractHttpError(e, 'Could not add furniture.'));
        },
      });
  }

  addContainer() {
    const f = this.selectedFurniture();
    const name = this.newContainerName.trim();
    if (!f || !name || this.saving()) return;
    this.saving.set(true);
    this.api.createContainer(f.id, name).subscribe({
      next: () => {
        this.saving.set(false);
        this.newContainerName = '';
        this.toast.success('Container added.');
        this.api.listContainers(f.id).subscribe((c) => this.containers.set(c));
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(extractHttpError(e, 'Could not add container.'));
      },
    });
  }

  async deleteContainer(id: number) {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Delete container?',
      message: 'This container will be removed.',
      confirmText: 'Delete',
    });
    if (!confirmed) return;
    this.api.deleteContainer(id).subscribe({
      next: () => {
        this.toast.success('Container deleted.');
        const f = this.selectedFurniture();
        if (f) this.api.listContainers(f.id).subscribe((c) => this.containers.set(c));
      },
      error: (e) => this.toast.error(extractHttpError(e, 'Could not delete container.')),
    });
  }
}
