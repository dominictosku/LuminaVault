import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin, of, switchMap } from 'rxjs';
import { AttachmentsApi } from '../../core/data-access/attachments-api';
import { InventoryApi } from '../../core/data-access/inventory-api';
import { SettingsApi } from '../../core/data-access/settings-api';
import { AssetCategory, Container, DocumentAttachment, Furniture, Item, ItemInput, Room } from '../../core/models';
import { ProtectedMediaService } from '../../core/protected-media.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ProtectedMediaSrcDirective } from '../../shared/protected-media-src.directive';
import { ToastService } from '../../shared/toast/toast.service';
import { calculateBatteryStatus } from './item-battery';

@Component({
  selector: 'app-item-form',
  imports: [FormsModule, RouterLink, ProtectedMediaSrcDirective, DatePipe],
  templateUrl: './item-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemFormComponent {
  protected api = inject(InventoryApi);
  private attachmentsApi = inject(AttachmentsApi);
  private settingsApi = inject(SettingsApi);
  private confirmDialog = inject(ConfirmDialogService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(ToastService);
  private media = inject(ProtectedMediaService);

  id = signal<number | null>(null);
  current = signal<Item | null>(null);
  saving = signal(false);
  uploading = signal(false);
  uploadingModel = signal(false);
  uploadingAttachment = signal(false);
  error = signal<string | null>(null);
  modelError = signal<string | null>(null);

  rooms = signal<Room[]>([]);
  furniture = signal<Furniture[]>([]);
  containers = signal<Container[]>([]);
  assetCategories = signal<AssetCategory[]>([]);

  selectedRoomId = signal<number | null>(null);
  selectedFurnitureId = signal<number | null>(null);

  furnitureInRoom = computed(() => {
    const id = this.selectedRoomId();
    return id == null ? [] : this.furniture().filter(f => f.roomId === id);
  });

  // Reactive signals for fields consumed by computed() signals so zoneless CD updates them.
  tagsRaw = signal('');
  purchaseDate = signal<string | null>(null);
  hasLithiumBattery = signal(false);
  batteryChargeIntervalMonths = signal<number | null>(3);
  lastChargedAt = signal<string | null>(null);

  model = {
    name: '',
    description: '' as string | null,
    category: null as string | null,
    brand: '' as string | null,
    model: '' as string | null,
    serialNumber: '' as string | null,
    value: null as number | null,
    warrantyUntil: null as string | null,
    quantity: 1,
    notes: '' as string | null,
    furnitureId: null as number | null,
    containerId: null as number | null,
  };

  tagPreview = computed(() =>
    this.tagsRaw().split(',').map(t => t.trim()).filter(t => t.length > 0));

  batteryStatus = computed(() => {
    if (!this.hasLithiumBattery()) return null;
    const item = this.current();
    return calculateBatteryStatus(
      this.hasLithiumBattery(),
      this.batteryChargeIntervalMonths(),
      this.lastChargedAt(),
      this.purchaseDate(),
      item?.createdAt ?? new Date().toISOString(),
    );
  });

  private pendingFurnitureParam: number | null = null;

  constructor() {
    const furnitureParam = this.route.snapshot.queryParamMap.get('furniture');
    if (furnitureParam && /^\d+$/.test(furnitureParam)) {
      this.pendingFurnitureParam = Number(furnitureParam);
    }

    this.settingsApi.listAssetCategories().subscribe({
      next: categories => this.assetCategories.set(categories),
      error: () => this.toast.error('Could not load asset categories.'),
    });

    this.api.listHouses().pipe(
      switchMap(houses => {
        if (!houses.length) return of({ rooms: [] as Room[], furniture: [] as Furniture[] });
        return forkJoin(houses.map(h => this.api.listRooms(h.id))).pipe(
          switchMap(roomLists => {
            const rooms = roomLists.flat();
            if (!rooms.length) return of({ rooms, furniture: [] as Furniture[] });
            return forkJoin(rooms.map(r => this.api.listFurniture(r.id))).pipe(
              switchMap(furnLists => of({ rooms, furniture: furnLists.flat() })),
            );
          }),
        );
      }),
    ).subscribe({
      next: r => {
        this.rooms.set(r.rooms);
        this.furniture.set(r.furniture);
        if (!this.id() && this.pendingFurnitureParam != null) {
          const target = r.furniture.find(f => f.id === this.pendingFurnitureParam);
          if (target) {
            this.selectedRoomId.set(target.roomId);
            this.selectedFurnitureId.set(target.id);
            this.model.furnitureId = target.id;
            this.refreshContainers();
          }
          this.pendingFurnitureParam = null;
        }
      },
      error: () => this.toast.error('Could not load rooms and furniture.'),
    });

    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(p => {
      const idStr = p.get('id');
      if (idStr) {
        const id = +idStr;
        this.id.set(id);
        this.api.getItem(id).subscribe({
          next: item => {
            this.current.set(item);
            this.model.name = item.name;
            this.model.category = item.category ?? null;
            this.model.description = item.description ?? null;
            this.model.brand = item.brand ?? null;
            this.model.model = item.model ?? null;
            this.model.serialNumber = item.serialNumber ?? null;
            this.model.value = item.value ?? null;
            this.purchaseDate.set(item.purchaseDate ? item.purchaseDate.substring(0, 10) : null);
            this.model.warrantyUntil = item.warrantyUntil ? item.warrantyUntil.substring(0, 10) : null;
            this.model.quantity = item.quantity;
            this.model.notes = item.notes ?? null;
            this.model.furnitureId = item.furnitureId ?? null;
            this.model.containerId = item.containerId ?? null;
            this.hasLithiumBattery.set(!!item.hasLithiumBattery);
            this.batteryChargeIntervalMonths.set(item.batteryChargeIntervalMonths ?? 3);
            this.lastChargedAt.set(item.lastChargedAt ? item.lastChargedAt.substring(0, 10) : null);
            this.tagsRaw.set(item.tags.join(', '));
            this.selectedRoomId.set(item.roomId ?? null);
            this.selectedFurnitureId.set(item.furnitureId ?? null);
            this.refreshContainers();
          },
          error: () => this.toast.error('Could not load asset.'),
        });
      }
    });
  }

  onRoomChange(roomId: number | null) {
    this.selectedRoomId.set(roomId);
    this.selectedFurnitureId.set(null);
    this.model.furnitureId = null;
    this.model.containerId = null;
    this.containers.set([]);
  }

  onFurnitureChange(furnitureId: number | null) {
    this.selectedFurnitureId.set(furnitureId);
    this.model.furnitureId = furnitureId;
    this.model.containerId = null;
    this.refreshContainers();
  }

  refreshContainers() {
    const fid = this.selectedFurnitureId();
    if (!fid) { this.containers.set([]); return; }
    this.api.listContainers(fid).subscribe({
      next: c => this.containers.set(c),
      error: () => this.containers.set([]),
    });
  }

  markChargedToday() {
    const todayStr = new Date().toISOString().substring(0, 10);
    this.lastChargedAt.set(todayStr);
    if (this.id()) {
      this.api.chargeItem(this.id()!).subscribe({
        next: updated => {
          this.current.set(updated);
          this.lastChargedAt.set(updated.lastChargedAt ? updated.lastChargedAt.substring(0, 10) : todayStr);
          this.toast.success('Marked battery as charged today.');
        },
        error: () => this.toast.error('Failed to mark as charged.'),
      });
    } else {
      this.toast.success('Last charged date set to today.');
    }
  }

  save() {
    if (!this.model.name.trim()) { this.error.set('Name required.'); return; }
    this.error.set(null);
    this.saving.set(true);
    const hasBattery = this.hasLithiumBattery();
    const pDate = this.purchaseDate();
    const lastCharged = this.lastChargedAt();
    const input: ItemInput = {
      ...this.model,
      tags: this.tagPreview(),
      roomId: this.selectedRoomId(),
      purchaseDate: pDate ? new Date(pDate).toISOString() : null,
      warrantyUntil: this.model.warrantyUntil ? new Date(this.model.warrantyUntil).toISOString() : null,
      hasLithiumBattery: hasBattery,
      batteryChargeIntervalMonths: hasBattery ? (this.batteryChargeIntervalMonths() ?? 3) : null,
      lastChargedAt: hasBattery && lastCharged ? new Date(lastCharged).toISOString() : null,
    };
    const isUpdate = this.id() != null;
    const op = isUpdate ? this.api.updateItem(this.id()!, input) : this.api.createItem(input);
    op.subscribe({
      next: r => {
        this.saving.set(false);
        if (!isUpdate) {
          this.toast.success('Asset created.');
          this.router.navigate(['/items', r.id]);
        } else {
          this.current.set(r);
          this.toast.success('Asset updated.');
        }
      },
      error: e => { this.saving.set(false); this.error.set(e?.error?.error ?? 'Save failed.'); },
    });
  }

  async remove() {
    if (!this.id()) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Delete asset?',
      message: 'This asset will be permanently deleted.',
      detail: 'Photos and the attached 3D model are removed with it.',
      confirmText: 'Delete',
    });
    if (!confirmed) return;
    this.api.deleteItem(this.id()!).subscribe({
      next: () => {
        this.toast.success('Asset deleted.');
        this.router.navigate(['/items']);
      },
      error: e => this.error.set(e?.error?.error ?? 'Delete failed.'),
    });
  }

  onUpload(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file || !this.id()) return;
    this.uploading.set(true);
    this.api.uploadItemPhoto(this.id()!, file).subscribe({
      next: () => {
        this.uploading.set(false);
        input.value = '';
        this.toast.success('Photo uploaded.');
        this.api.getItem(this.id()!).subscribe(i => this.current.set(i));
      },
      error: e => {
        this.uploading.set(false);
        input.value = '';
        this.error.set(e?.error?.error ?? 'Photo upload failed.');
      },
    });
  }

  removePhoto(id: number) {
    this.api.deletePhoto(id).subscribe({
      next: () => {
        this.toast.success('Photo removed.');
        if (this.id()) this.api.getItem(this.id()!).subscribe(i => this.current.set(i));
      },
      error: e => this.toast.error(e?.error?.error ?? 'Could not remove photo.'),
    });
  }

  onUploadAttachment(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file || !this.id()) return;
    this.uploadingAttachment.set(true);
    this.api.uploadItemAttachment(this.id()!, file).subscribe({
      next: () => {
        this.uploadingAttachment.set(false);
        input.value = '';
        this.toast.success('Document uploaded.');
        this.api.getItem(this.id()!).subscribe(i => this.current.set(i));
      },
      error: e => {
        this.uploadingAttachment.set(false);
        input.value = '';
        this.error.set(e?.error?.error ?? 'Upload failed.');
      },
    });
  }

  removeAttachment(id: number) {
    this.attachmentsApi.deleteAttachment(id).subscribe({
      next: () => {
        this.toast.success('Document removed.');
        if (this.id()) this.api.getItem(this.id()!).subscribe(i => this.current.set(i));
      },
      error: e => this.toast.error(e?.error?.error ?? 'Could not remove document.'),
    });
  }

  openAttachment(attachment: DocumentAttachment) {
    this.media.open(this.attachmentsApi.attachmentUrl(attachment));
  }

  onUploadModel(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file || !this.id()) return;
    this.modelError.set(null);
    this.uploadingModel.set(true);
    this.api.uploadItemModel(this.id()!, file).subscribe({
      next: () => {
        this.uploadingModel.set(false);
        input.value = '';
        this.toast.success('3D model uploaded.');
        this.api.getItem(this.id()!).subscribe(i => this.current.set(i));
      },
      error: e => {
        this.uploadingModel.set(false);
        input.value = '';
        this.modelError.set(e?.error?.error ?? 'Upload failed.');
      },
    });
  }

  removeModel() {
    if (!this.id()) return;
    this.api.deleteItemModel(this.id()!).subscribe({
      next: () => {
        this.toast.success('3D model removed.');
        this.api.getItem(this.id()!).subscribe(i => this.current.set(i));
      },
      error: e => this.toast.error(e?.error?.error ?? 'Could not remove 3D model.'),
    });
  }
}
