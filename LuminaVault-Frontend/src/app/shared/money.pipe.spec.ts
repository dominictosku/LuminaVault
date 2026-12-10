import { describe, expect, it } from 'vitest';
import { formatMoney } from '../core/format';
import { MoneyPipe } from './money.pipe';

describe('MoneyPipe', () => {
  const pipe = new MoneyPipe();

  it('defaults to CHF using de-CH formatting consistent with formatMoney', () => {
    expect(pipe.transform(1250.5)).toBe(formatMoney(1250.5, 'CHF'));
    expect(pipe.transform(null)).toBe(formatMoney(0, 'CHF'));
    expect(pipe.transform(undefined)).toBe(formatMoney(0, 'CHF'));
  });

  it('respects explicit currency codes and Angular-style digitsInfo', () => {
    expect(pipe.transform(1234.5678, 'EUR', '1.0-0')).toBe(
      formatMoney(1234.5678, 'EUR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    );
    expect(pipe.transform(0.1234, 'USD', '1.2-4')).toBe(
      formatMoney(0.1234, 'USD', { minimumFractionDigits: 2, maximumFractionDigits: 4 }),
    );
  });
});
