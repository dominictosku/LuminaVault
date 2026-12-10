import { FormControl, FormGroup } from '@angular/forms';

/** Builds controls without widening nullable field types or adding reset-to-null state. */
export function typedForm<T extends object>(
  values: T,
): FormGroup<{ [K in keyof T]-?: FormControl<T[K]> }> {
  const controls = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      new FormControl(value, { nonNullable: true }),
    ]),
  );
  return new FormGroup(controls) as unknown as FormGroup<{ [K in keyof T]-?: FormControl<T[K]> }>;
}
