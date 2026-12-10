import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { SettingsApi } from '../../core/data-access/settings-api';
import { FinanceCategory, FinanceCategoryRule, FinanceCategoryRuleInput } from '../../core/models';
import { FinanceReferenceStore } from '../../core/stores/finance-reference.store';
import { CrudFormController } from '../../shared/crud-form/crud-form.controller';
import { ToastService } from '../../shared/toast/toast.service';

@Component({
  selector: 'app-settings-rules',
  imports: [FormsModule],
  providers: [CrudFormController],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
      <section class="surface p-5">
        <div class="flex items-center justify-between mb-4">
          <h2 class="font-medium flex items-center gap-2">
            <i class="pi pi-tags text-violet-300"></i> Auto-categorization rules
          </h2>
          <button type="button" class="btn btn-primary" (click)="reset()">
            <i class="pi pi-plus"></i> Rule
          </button>
        </div>

        @if (loading()) {
          <div class="space-y-2">
            @for (_ of [1, 2, 3, 4]; track _) {
              <div class="surface-muted h-12 animate-pulse"></div>
            }
          </div>
        } @else if (rules().length === 0) {
          <div class="text-sm text-slate-500">No rules yet.</div>
        } @else {
          <div class="divide-y divide-white/5">
            @for (rule of rules(); track rule.id) {
              <button
                type="button"
                class="w-full py-3 flex items-center gap-3 text-left hover:bg-white/5 px-2 rounded-lg transition"
                (click)="edit(rule)"
              >
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  [class.bg-emerald-300]="rule.isActive"
                  [class.bg-slate-600]="!rule.isActive"
                ></span>
                <span class="font-medium flex-1">{{ rule.pattern }}</span>
                <span class="text-sm text-slate-300">{{ rule.category }}</span>
                <span class="text-xs text-slate-500">#{{ rule.priority }}</span>
              </button>
            }
          </div>
        }
      </section>

      <aside class="surface p-5 h-fit">
        <h2 class="font-medium flex items-center gap-2 mb-4">
          <i class="pi pi-sparkles text-violet-300"></i>
          {{ editingId() ? 'Edit rule' : 'New rule' }}
        </h2>

        <form (ngSubmit)="save()" class="space-y-4">
          <div>
            <label class="label">Contains</label>
            <input class="input" name="pattern" [(ngModel)]="model.pattern" required />
          </div>
          <div>
            <label class="label">Category</label>
            <input
              class="input"
              name="ruleCategory"
              list="financeCategoryNames"
              [(ngModel)]="model.category"
              required
            />
            <datalist id="financeCategoryNames">
              @for (category of financeCategories(); track category.id) {
                <option [value]="category.name"></option>
              }
            </datalist>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label class="surface-muted p-3 flex items-center gap-2">
              <input type="checkbox" name="matchPayee" [(ngModel)]="model.matchPayee" />
              <span class="text-sm">Payee</span>
            </label>
            <label class="surface-muted p-3 flex items-center gap-2">
              <input type="checkbox" name="matchDescription" [(ngModel)]="model.matchDescription" />
              <span class="text-sm">Description</span>
            </label>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label>
              <span class="label">Priority</span>
              <input class="input" type="number" name="rulePriority" [(ngModel)]="model.priority" />
            </label>
            <label class="surface-muted p-3 flex items-center gap-2 mt-6">
              <input type="checkbox" name="isActive" [(ngModel)]="model.isActive" />
              <span class="text-sm">Active</span>
            </label>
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
export class SettingsRulesComponent {
  private api = inject(SettingsApi);
  private refStore = inject(FinanceReferenceStore);
  private toast = inject(ToastService);
  protected crud =
    inject<CrudFormController<FinanceCategoryRuleInput, FinanceCategoryRule>>(CrudFormController);
  protected editingId = this.crud.editingId;
  protected saving = this.crud.saving;
  protected error = this.crud.error;

  rules = signal<FinanceCategoryRule[]>([]);
  financeCategories = signal<FinanceCategory[]>([]);
  loading = signal(true);
  model: FinanceCategoryRuleInput = this.defaultModel();

  constructor() {
    this.crud.configure({
      create: (input) => this.api.createFinanceCategoryRule(input),
      update: (id, input) => this.api.updateFinanceCategoryRule(id, input),
      delete: (id) => this.api.deleteFinanceCategoryRule(id),
      toastSubject: 'Rule',
      saveErrorFallback: 'Save failed.',
      onSaved: () => {
        this.reset();
        this.fetch(true);
      },
      onRemoved: () => {
        this.reset();
        this.fetch(true);
      },
    });
    this.fetch();
  }

  fetch(force = false) {
    this.loading.set(true);
    forkJoin({
      rules: this.refStore.loadFinanceCategoryRules(force),
      categories: this.refStore.loadFinanceCategories(force),
    }).subscribe({
      next: (r) => {
        this.rules.set(r.rules);
        this.financeCategories.set(r.categories);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('Could not load category rules.');
      },
    });
  }

  edit(rule: FinanceCategoryRule) {
    this.crud.startEdit(rule.id);
    this.model = {
      pattern: rule.pattern,
      category: rule.category,
      matchPayee: rule.matchPayee,
      matchDescription: rule.matchDescription,
      isActive: rule.isActive,
      priority: rule.priority,
    };
  }

  save() {
    if (!this.model.pattern.trim() || !this.model.category.trim()) {
      this.crud.error.set('Pattern and category are required.');
      return;
    }
    if (!this.model.matchPayee && !this.model.matchDescription) {
      this.crud.error.set('Choose at least one field to match.');
      return;
    }
    this.crud.save({
      ...this.model,
      pattern: this.model.pattern.trim(),
      category: this.model.category.trim(),
      priority: Number(this.model.priority) || 0,
    });
  }

  remove() {
    this.crud.remove({
      title: 'Delete category rule?',
      message: 'This rule will stop auto-categorizing matching transactions.',
      confirmText: 'Delete',
    });
  }

  reset() {
    this.crud.cancel();
    this.model = this.defaultModel();
  }

  private defaultModel(): FinanceCategoryRuleInput {
    return {
      pattern: '',
      category: '',
      matchPayee: true,
      matchDescription: true,
      isActive: true,
      priority: this.rules().length + 1,
    };
  }
}
