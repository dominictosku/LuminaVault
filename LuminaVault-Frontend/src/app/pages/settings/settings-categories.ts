import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SettingsApi } from '../../core/data-access/settings-api';
import { extractHttpError } from '../../core/format';
import {
  AssetCategory,
  AssetCategoryInput,
  FinanceCategory,
  FinanceCategoryInput,
} from '../../core/models';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import { InventoryTreeStore } from '../../core/stores/inventory-tree.store';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/toast/toast.service';

type EditableCategory = AssetCategory | FinanceCategory;
type CategoryInput = AssetCategoryInput | FinanceCategoryInput;

@Component({
  selector: 'app-settings-categories',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
      <section class="surface p-5">
        <div class="flex items-center justify-between mb-4">
          <h2 class="font-medium flex items-center gap-2">
            <i class="pi pi-tags text-violet-300"></i>
            {{ kind() === 'assets' ? 'Asset categories' : 'Transaction & subscription categories' }}
          </h2>
          <button type="button" class="btn btn-primary" (click)="reset()">
            <i class="pi pi-plus"></i> Category
          </button>
        </div>

        @if (loading()) {
          <div class="space-y-2">
            @for (_ of [1, 2, 3, 4]; track _) {
              <div class="surface-muted h-12 animate-pulse"></div>
            }
          </div>
        } @else if (categories().length === 0) {
          <div class="text-sm text-slate-500">No categories yet.</div>
        } @else {
          <div class="divide-y divide-white/5">
            @for (category of categories(); track category.id) {
              <button
                type="button"
                class="w-full py-3 flex items-center gap-3 text-left hover:bg-white/5 px-2 rounded-lg transition"
                (click)="edit(category)"
              >
                <span
                  class="w-3 h-3 rounded-sm shrink-0"
                  [style.background]="category.color"
                ></span>
                <span class="font-medium flex-1">{{ category.name }}</span>
                <span class="text-xs text-slate-500">#{{ category.sortOrder }}</span>
              </button>
            }
          </div>
        }
      </section>

      <aside class="surface p-5 h-fit">
        <h2 class="font-medium flex items-center gap-2 mb-4">
          <i class="pi pi-pen-to-square text-violet-300"></i>
          {{ editingId() ? 'Edit category' : 'New category' }}
        </h2>

        <form (ngSubmit)="save()" class="space-y-4">
          <div>
            <label class="label">Name</label>
            <input class="input" name="name" [(ngModel)]="model.name" required />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="label">Color</label>
              <input class="input" name="color" [(ngModel)]="model.color" />
            </div>
            <div>
              <label class="label">Sort order</label>
              <input class="input" type="number" name="sortOrder" [(ngModel)]="model.sortOrder" />
            </div>
          </div>
          <div class="flex gap-2 flex-wrap">
            @for (color of colors; track color) {
              <button
                type="button"
                class="w-8 h-8 rounded-lg border border-white/10"
                [style.background]="color"
                [class.ring-2]="model.color === color"
                [class.ring-violet-300]="model.color === color"
                (click)="model.color = color"
              ></button>
            }
          </div>
          @if (error()) {
            <div
              class="text-red-300 text-sm bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2"
            >
              {{ error() }}
            </div>
          }
          <div class="flex gap-2">
            @if (editingId()) {
              <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="saving()">
                <i class="pi pi-trash"></i>
              </button>
            }
            <button type="button" class="btn btn-ghost flex-1 justify-center" (click)="reset()">
              Cancel
            </button>
            <button
              class="btn btn-primary flex-1 justify-center"
              type="submit"
              [disabled]="saving()"
            >
              @if (saving()) {
                <i class="pi pi-spin pi-spinner"></i>
              } @else {
                <i class="pi pi-check"></i>
              }
              Save
            </button>
          </div>
        </form>
      </aside>
    </div>
  `,
})
export class SettingsCategoriesComponent {
  kind = input.required<'assets' | 'finance'>();

  private api = inject(SettingsApi);
  private financeStore = inject(FinanceReferenceStore);
  private inventoryStore = inject(InventoryTreeStore);
  private confirmDialog = inject(ConfirmDialogService);
  private toast = inject(ToastService);

  categories = signal<EditableCategory[]>([]);
  loading = signal(true);
  saving = signal(false);
  error = signal<string | null>(null);
  editingId = signal<number | null>(null);
  colors = ['#7c3aed', '#ec4899', '#06b6d4', '#22c55e', '#f59e0b', '#ef4444', '#94a3b8'];
  model: CategoryInput = this.defaultModel();

  private subject = computed(() =>
    this.kind() === 'assets' ? 'Asset category' : 'Finance category',
  );

  constructor() {
    effect(() => {
      const k = this.kind();
      this.reset();
      this.fetch(k);
    });
  }

  fetch(kind = this.kind(), force = false) {
    this.loading.set(true);
    const req$ =
      kind === 'assets'
        ? this.inventoryStore.loadAssetCategories(force)
        : this.financeStore.loadFinanceCategories(force);
    req$.subscribe({
      next: (rows) => {
        this.categories.set(rows);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('Could not load categories.');
      },
    });
  }

  edit(category: EditableCategory) {
    this.editingId.set(category.id);
    this.error.set(null);
    this.model = { name: category.name, color: category.color, sortOrder: category.sortOrder };
  }

  save() {
    if (!this.model.name.trim()) {
      this.error.set('Category name is required.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    const input = {
      ...this.model,
      name: this.model.name.trim(),
      color: this.model.color || '#7c3aed',
      sortOrder: Number(this.model.sortOrder) || 0,
    };
    const isUpdate = this.editingId() != null;
    const op =
      this.kind() === 'assets'
        ? isUpdate
          ? this.api.updateAssetCategory(this.editingId()!, input)
          : this.api.createAssetCategory(input)
        : isUpdate
          ? this.api.updateFinanceCategory(this.editingId()!, input)
          : this.api.createFinanceCategory(input);

    op.subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(`${this.subject()} ${isUpdate ? 'updated' : 'created'}.`);
        this.reset();
        this.fetch(this.kind(), true);
      },
      error: (e) => {
        this.saving.set(false);
        this.error.set(extractHttpError(e, 'Save failed.'));
      },
    });
  }

  async remove() {
    if (!this.editingId()) return;
    const label = this.kind() === 'assets' ? 'asset' : 'finance';
    const confirmed = await this.confirmDialog.confirm({
      title: `Delete ${label} category?`,
      message: `This ${label} category will be removed from the predefined dropdowns.`,
      detail: 'Existing records keep their category text.',
      confirmText: 'Delete',
    });
    if (!confirmed) return;

    const op =
      this.kind() === 'assets'
        ? this.api.deleteAssetCategory(this.editingId()!)
        : this.api.deleteFinanceCategory(this.editingId()!);
    op.subscribe({
      next: () => {
        this.toast.success(`${this.subject()} deleted.`);
        this.reset();
        this.fetch(this.kind(), true);
      },
      error: (e) => this.error.set(extractHttpError(e, 'Delete failed.')),
    });
  }

  reset() {
    this.editingId.set(null);
    this.error.set(null);
    this.model = this.defaultModel();
  }

  private defaultModel(): CategoryInput {
    return { name: '', color: '#7c3aed', sortOrder: this.categories().length + 1 };
  }
}
