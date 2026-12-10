import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialogService } from '../confirm-dialog/confirm-dialog.service';
import { ToastService } from '../toast/toast.service';
import { CrudFormController } from './crud-form.controller';

describe('CrudFormController', () => {
  function setup(confirmResult = true) {
    const confirm = vi.fn().mockResolvedValue(confirmResult);
    const toastSuccess = vi.fn();
    const toastError = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        CrudFormController,
        { provide: ConfirmDialogService, useValue: { confirm } },
        { provide: ToastService, useValue: { success: toastSuccess, error: toastError } },
      ],
    });
    const controller =
      TestBed.inject<CrudFormController<{ name: string }, { id: number; name: string }>>(
        CrudFormController,
      );
    return { controller, confirm, toastSuccess, toastError };
  }

  it('creates an entity when not editing and updates when editingId is set', () => {
    const { controller, toastSuccess } = setup();
    const create = vi.fn().mockReturnValue(of({ id: 1, name: 'A' }));
    const update = vi.fn().mockReturnValue(of({ id: 1, name: 'B' }));
    const onSaved = vi.fn();

    controller.configure({
      create,
      update,
      delete: () => of(void 0),
      toastSubject: 'Loan',
      onSaved,
    });

    controller.save({ name: 'A' });
    expect(create).toHaveBeenCalledWith({ name: 'A' });
    expect(toastSuccess).toHaveBeenCalledWith('Loan created.');

    controller.startEdit(1);
    controller.save({ name: 'B' });
    expect(update).toHaveBeenCalledWith(1, { name: 'B' });
    expect(toastSuccess).toHaveBeenCalledWith('Loan updated.');
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it('surfaces inline error and toast when delete fails', async () => {
    const { controller, toastError } = setup(true);
    const onRemoved = vi.fn();
    controller.configure({
      create: () => of({ id: 1, name: 'A' }),
      update: () => of({ id: 1, name: 'A' }),
      delete: () => throwError(() => ({ error: { error: 'Cannot delete in-use record.' } })),
      toastSubject: 'Budget',
      onRemoved,
    });

    controller.startEdit(42);
    await controller.remove({ title: 'Delete?', message: 'Sure?', confirmText: 'Delete' });

    expect(controller.saving()).toBe(false);
    expect(controller.error()).toBe('Cannot delete in-use record.');
    expect(toastError).toHaveBeenCalledWith('Cannot delete in-use record.');
    expect(onRemoved).not.toHaveBeenCalled();
  });
});
