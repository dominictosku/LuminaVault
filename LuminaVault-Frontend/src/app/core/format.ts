const formatters = new Map<string, Intl.NumberFormat>();

/**
 * Memoized Intl.NumberFormat currency formatter (de-CH locale) so templates and
 * computed signals don't allocate a fresh Intl.NumberFormat on every check.
 */
export function formatMoney(value: number | null | undefined, currency = 'CHF'): string {
  const code = (currency || 'CHF').toUpperCase();
  let fmt = formatters.get(code);
  if (!fmt) {
    fmt = new Intl.NumberFormat('de-CH', { style: 'currency', currency: code });
    formatters.set(code, fmt);
  }
  return fmt.format(value ?? 0);
}

/** Extracts the backend `{ error: string }` message from an Angular HttpErrorResponse. */
export function extractHttpError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'error' in err) {
    const body = (err as { error: unknown }).error;
    if (body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string') {
      return (body as { error: string }).error;
    }
  }
  return fallback;
}
