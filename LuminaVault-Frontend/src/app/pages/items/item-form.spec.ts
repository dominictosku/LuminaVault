import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AttachmentsApi } from '../../core/data-access/attachments-api';
import { InventoryApi } from '../../core/data-access/inventory-api';
import { SettingsApi } from '../../core/data-access/settings-api';
import { ProtectedMediaService } from '../../core/protected-media.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/toast/toast.service';
import { ItemFormComponent } from './item-form';

describe('ItemFormComponent zoneless signal reactivity', () => {
  function create() {
    const createItem = vi
      .fn()
      .mockReturnValue(of({ id: 99, name: 'Camera', tags: ['electronics', 'travel'] }));
    const navigate = vi.fn();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: InventoryApi,
          useValue: {
            listHouses: () => of([]),
            createItem,
            updateItem: vi.fn(),
            getItem: vi.fn(),
            listContainers: () => of([]),
          },
        },
        {
          provide: AttachmentsApi,
          useValue: { deleteAttachment: vi.fn(), attachmentUrl: vi.fn() },
        },
        { provide: SettingsApi, useValue: { listAssetCategories: () => of([]) } },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn() } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
        { provide: ProtectedMediaService, useValue: { open: vi.fn() } },
        { provide: Router, useValue: { navigate } },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({})),
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
        },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new ItemFormComponent());
    return { component, createItem, navigate };
  }

  it('recomputes tagPreview reactively and submits parsed tags on save', () => {
    const { component, createItem } = create();
    component.form.controls.name.setValue('Camera');
    component.form.controls.tagsRaw.setValue('electronics, travel, , photo');

    expect(component.tagPreview()).toEqual(['electronics', 'travel', 'photo']);

    component.save();
    expect(createItem).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Camera',
        tags: ['electronics', 'travel', 'photo'],
      }),
    );
  });

  it('recomputes batteryStatus reactively when battery signals change', () => {
    const { component } = create();
    expect(component.batteryStatus()).toBeNull();

    component.form.controls.hasLithiumBattery.setValue(true);
    component.form.controls.batteryChargeIntervalMonths.setValue(3);
    component.form.controls.lastChargedAt.setValue('2020-01-01');

    const overdue = component.batteryStatus();
    expect(overdue).not.toBeNull();
    expect(overdue!.overdue).toBe(true);

    component.form.controls.lastChargedAt.setValue(new Date().toISOString().substring(0, 10));
    expect(component.batteryStatus()!.overdue).toBe(false);
  });
});
