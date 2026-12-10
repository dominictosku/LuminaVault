import { typedForm } from '../../shared/crud-form/typed-form';
import { Subject, switchMap, of, catchError } from 'rxjs';
import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { InventoryApi } from '../../core/data-access/inventory-api';
import { extractHttpError } from '../../core/format';
import { InventoryTreeStore } from '../../core/stores/inventory-tree.store';
import { AssetCategory, Container, Furniture, Item, ItemInput, Room } from '../../core/models';
import { DocumentAttachmentsPanelComponent } from '../../shared/attachments/document-attachments-panel';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ProtectedMediaSrcDirective } from '../../shared/protected-media-src.directive';
import { ToastService } from '../../shared/toast/toast.service';
import { calculateBatteryStatus } from './item-battery';

@Component({
  selector: 'app-item-form',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    ProtectedMediaSrcDirective,
    DatePipe,
    DocumentAttachmentsPanelComponent,
  ],
  templateUrl: './item-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemFormComponent {
  protected api = inject(InventoryApi);
  private treeStore = inject(InventoryTreeStore);
  private confirmDialog = inject(ConfirmDialogService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(ToastService);

  readonly form = typedForm({
    version: null as string | null,
    roomId: null as number | null,
    tagsRaw: '',
    purchaseDate: null as string | null,
    hasLithiumBattery: false,
    batteryChargeIntervalMonths: 3 as number | null,
    lastChargedAt: null as string | null,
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
  });
  id = signal<number | null>(null);
  current = signal<Item | null>(null);
  saving = signal(false);
  uploading = signal(false);
  uploadingModel = signal(false);
  error = signal<string | null>(null);
  modelError = signal<string | null>(null);

  rooms = signal<Room[]>([]);
  furniture = signal<Furniture[]>([]);
  containers = signal<Container[]>([]);
  assetCategories = signal<AssetCategory[]>([]);

  selectedRoomId = toSignal(this.form.controls.roomId.valueChanges, {
    initialValue: this.form.controls.roomId.value,
  });
  selectedFurnitureId = toSignal(this.form.controls.furnitureId.valueChanges, {
    initialValue: this.form.controls.furnitureId.value,
  });

  furnitureInRoom = computed(() => {
    const id = this.selectedRoomId();
    return id == null ? [] : this.furniture().filter((f) => f.roomId === id);
  });

  // Reactive signals for fields consumed by computed() signals so zoneless CD updates them.
  tagsRaw = toSignal(this.form.controls.tagsRaw.valueChanges, {
    initialValue: this.form.controls.tagsRaw.value,
  });
  purchaseDate = toSignal(this.form.controls.purchaseDate.valueChanges, {
    initialValue: this.form.controls.purchaseDate.value,
  });
  hasLithiumBattery = toSignal(this.form.controls.hasLithiumBattery.valueChanges, {
    initialValue: this.form.controls.hasLithiumBattery.value,
  });
  batteryChargeIntervalMonths = toSignal(
    this.form.controls.batteryChargeIntervalMonths.valueChanges,
    { initialValue: this.form.controls.batteryChargeIntervalMonths.value },
  );
  lastChargedAt = toSignal(this.form.controls.lastChargedAt.valueChanges, {
    initialValue: this.form.controls.lastChargedAt.value,
  });

  get model() {
    return this.form.getRawValue();
  }

  tagPreview = computed(() =>
    this.tagsRaw()
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0),
  );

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

  private containerFetch = new Subject<number | null>();
  private pendingFurnitureParam: number | null = null;

  constructor() {
    this.containerFetch
      .pipe(
        switchMap((id) =>
          id ? this.api.listContainers(id).pipe(catchError(() => of([]))) : of([]),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((containers) => this.containers.set(containers));
    this.form.controls.roomId.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      if (this.form.controls.roomId.dirty) {
        this.form.patchValue({ furnitureId: null, containerId: null });
        this.containers.set([]);
      }
    });
    this.form.controls.furnitureId.valueChanges.pipe(takeUntilDestroyed()).subscribe((id) => {
      if (this.form.controls.furnitureId.dirty) this.form.controls.containerId.setValue(null);
      this.containerFetch.next(id);
    });

    const furnitureParam = this.route.snapshot.queryParamMap.get('furniture');
    if (furnitureParam && /^\d+$/.test(furnitureParam)) {
      this.pendingFurnitureParam = Number(furnitureParam);
    }

    this.treeStore.loadAssetCategories().subscribe({
      next: (categories) => this.assetCategories.set(categories),
      error: () => this.toast.error('Could not load asset categories.'),
    });

    this.treeStore.loadTree().subscribe({
      next: (r) => {
        this.rooms.set(r.rooms);
        this.furniture.set(r.furniture);
        if (!this.id() && this.pendingFurnitureParam != null) {
          const target = r.furniture.find((f) => f.id === this.pendingFurnitureParam);
          if (target) {
            this.form.controls.roomId.setValue(target.roomId);
            this.form.controls.furnitureId.setValue(target.id);
            this.form.controls.furnitureId.setValue(target.id);
            this.refreshContainers();
          }
          this.pendingFurnitureParam = null;
        }
      },
      error: () => this.toast.error('Could not load rooms and furniture.'),
    });

    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((p) => {
      const idStr = p.get('id');
      if (idStr) {
        const id = +idStr;
        this.id.set(id);
        this.api.getItem(id).subscribe({
          next: (item) => {
            this.current.set(item);
            this.form.controls.version.setValue(item.version ?? null);
            this.form.controls.name.setValue(item.name);
            this.form.controls.category.setValue(item.category ?? null);
            this.form.controls.description.setValue(item.description ?? null);
            this.form.controls.brand.setValue(item.brand ?? null);
            this.form.controls.model.setValue(item.model ?? null);
            this.form.controls.serialNumber.setValue(item.serialNumber ?? null);
            this.form.controls.value.setValue(item.value ?? null);
            this.form.controls.purchaseDate.setValue(
              item.purchaseDate ? item.purchaseDate.substring(0, 10) : null,
            );
            this.form.controls.warrantyUntil.setValue(
              item.warrantyUntil ? item.warrantyUntil.substring(0, 10) : null,
            );
            this.form.controls.quantity.setValue(item.quantity);
            this.form.controls.notes.setValue(item.notes ?? null);
            this.form.controls.furnitureId.setValue(item.furnitureId ?? null);
            this.form.controls.containerId.setValue(item.containerId ?? null);
            this.form.controls.hasLithiumBattery.setValue(!!item.hasLithiumBattery);
            this.form.controls.batteryChargeIntervalMonths.setValue(
              item.batteryChargeIntervalMonths ?? 3,
            );
            this.form.controls.lastChargedAt.setValue(
              item.lastChargedAt ? item.lastChargedAt.substring(0, 10) : null,
            );
            this.form.controls.tagsRaw.setValue(item.tags.join(', '));
            this.form.controls.roomId.setValue(item.roomId ?? null);
            this.form.controls.furnitureId.setValue(item.furnitureId ?? null);
            this.refreshContainers();
          },
          error: () => this.toast.error('Could not load asset.'),
        });
      }
    });
  }

  onRoomChange(roomId: number | null) {
    this.form.controls.roomId.setValue(roomId);
    this.form.controls.furnitureId.setValue(null);
    this.form.controls.furnitureId.setValue(null);
    this.form.controls.containerId.setValue(null);
    this.containers.set([]);
  }

  onFurnitureChange(furnitureId: number | null) {
    this.form.controls.furnitureId.setValue(furnitureId);
    this.form.controls.furnitureId.setValue(furnitureId);
    this.form.controls.containerId.setValue(null);
    this.refreshContainers();
  }

  refreshContainers() {
    this.containerFetch.next(this.selectedFurnitureId());
  }

  markChargedToday() {
    const todayStr = new Date().toISOString().substring(0, 10);
    this.form.controls.lastChargedAt.setValue(todayStr);
    if (this.id()) {
      this.api.chargeItem(this.id()!).subscribe({
        next: (updated) => {
          this.current.set(updated);
          this.form.controls.version.setValue(updated.version ?? null);
          this.form.controls.lastChargedAt.setValue(
            updated.lastChargedAt ? updated.lastChargedAt.substring(0, 10) : todayStr,
          );
          this.toast.success('Marked battery as charged today.');
        },
        error: () => this.toast.error('Failed to mark as charged.'),
      });
    } else {
      this.toast.success('Last charged date set to today.');
    }
  }

  save() {
    if (!this.model.name.trim()) {
      this.error.set('Name required.');
      return;
    }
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
      warrantyUntil: this.model.warrantyUntil
        ? new Date(this.model.warrantyUntil).toISOString()
        : null,
      hasLithiumBattery: hasBattery,
      batteryChargeIntervalMonths: hasBattery ? (this.batteryChargeIntervalMonths() ?? 3) : null,
      lastChargedAt: hasBattery && lastCharged ? new Date(lastCharged).toISOString() : null,
    };
    const isUpdate = this.id() != null;
    const op = isUpdate ? this.api.updateItem(this.id()!, input) : this.api.createItem(input);
    op.subscribe({
      next: (r) => {
        this.saving.set(false);
        if (!isUpdate) {
          this.toast.success('Asset created.');
          this.router.navigate(['/items', r.id]);
        } else {
          this.current.set(r);
          this.toast.success('Asset updated.');
        }
      },
      error: (e) => {
        this.saving.set(false);
        this.error.set(e?.error?.error ?? 'Save failed.');
      },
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
      error: (e) => this.error.set(e?.error?.error ?? 'Delete failed.'),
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
        this.api.getItem(this.id()!).subscribe((i) => this.current.set(i));
      },
      error: (e) => {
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
        if (this.id()) this.api.getItem(this.id()!).subscribe((i) => this.current.set(i));
      },
      error: (e) => this.toast.error(e?.error?.error ?? 'Could not remove photo.'),
    });
  }

  readonly uploadItemAttachment = (file: File) => this.api.uploadItemAttachment(this.id()!, file);

  reloadItem() {
    if (this.id()) {
      this.api.getItem(this.id()!).subscribe((i) => this.current.set(i));
    }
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
        this.reloadItem();
      },
      error: (e) => {
        this.uploadingModel.set(false);
        input.value = '';
        this.modelError.set(extractHttpError(e, 'Upload failed.'));
      },
    });
  }

  removeModel() {
    if (!this.id()) return;
    this.api.deleteItemModel(this.id()!).subscribe({
      next: () => {
        this.toast.success('3D model removed.');
        this.reloadItem();
      },
      error: (e) => this.toast.error(extractHttpError(e, 'Could not remove 3D model.')),
    });
  }
}
