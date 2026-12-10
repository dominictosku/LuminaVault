import { userPreferences, displayExchangeRates } from './user-preferences';
const formatters = new Map<string, Intl.NumberFormat>();

export interface MoneyFormatOptions {
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
}

/**
 * Memoized Intl.NumberFormat currency formatter (de-CH locale) so templates and
 * computed signals don't allocate a fresh Intl.NumberFormat on every check.
 */
export function formatMoney(
  value: number | null | undefined,
  currency = 'CHF',
  options?: MoneyFormatOptions,
): string {
  const preferences = userPreferences();
  if (preferences.privacy) return '••••';
  let code = (currency || 'CHF').toUpperCase();
  const rates = displayExchangeRates();
  const target = preferences.baseCurrency;
  if (target && rates[code] > 0 && rates[target] > 0) {
    value = ((value ?? 0) * rates[code]) / rates[target];
    code = target;
  }
  const min = options?.minimumFractionDigits;
  const max = options?.maximumFractionDigits;
  const key = `${preferences.locale}|${code}|${min ?? ''}|${max ?? ''}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    const intlOptions: Intl.NumberFormatOptions = { style: 'currency', currency: code };
    if (min !== undefined) intlOptions.minimumFractionDigits = min;
    if (max !== undefined) intlOptions.maximumFractionDigits = max;
    fmt = new Intl.NumberFormat(preferences.locale, intlOptions);
    formatters.set(key, fmt);
  }
  return fmt.format(value ?? 0);
}

/** Extracts the backend `{ error: string }` message from an Angular HttpErrorResponse. */
export function extractHttpError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'error' in err) {
    const body = (err as { error: unknown }).error;
    if (body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string')
      return body.detail;
    if (
      body &&
      typeof body === 'object' &&
      'error' in body &&
      typeof (body as { error: unknown }).error === 'string'
    ) {
      return (body as { error: string }).error;
    }
  }
  return fallback;
}
