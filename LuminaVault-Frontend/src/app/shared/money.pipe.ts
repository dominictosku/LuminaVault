import { Pipe, PipeTransform } from '@angular/core';
import { formatMoney, MoneyFormatOptions } from '../core/format';

/**
 * Unified de-CH currency pipe backed by `formatMoney`. Replaces Angular's
 * locale-default currency pipe so every page formats amounts consistently
 * (e.g. `CHF 1'250.50`) while keeping English DatePipe formatting intact.
 *
 * Accepts Angular-style digitsInfo strings like `'1.0-0'` or `'1.2-4'`.
 */
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(
    value: number | null | undefined,
    currency = 'CHF',
    digitsInfo?: string,
  ): string {
    return formatMoney(value, currency, parseDigitsInfo(digitsInfo));
  }
}

function parseDigitsInfo(digitsInfo?: string): MoneyFormatOptions | undefined {
  if (!digitsInfo) return undefined;
  const match = /^\d+\.(\d+)-(\d+)$/.exec(digitsInfo.trim());
  if (!match) return undefined;
  return {
    minimumFractionDigits: Number(match[1]),
    maximumFractionDigits: Number(match[2]),
  };
}
