import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { extractBlobHttpError, fileNameFromContentDisposition } from './file-download';
import { extractHttpError, formatMoney } from './format';
import { buildSvgAreaPaths, computeChartBounds } from '../shared/charts/svg-line-chart';

describe('format and download utilities', () => {
  it('formats currency values using cached de-CH Intl.NumberFormat', () => {
    const formatted = formatMoney(1250.5, 'CHF');
    expect(formatted).toContain('1');
    expect(formatted).toContain('250.50');
    expect(formatMoney(null, 'EUR')).toContain('0.00');
  });

  it('extracts backend error messages from HttpErrorResponse JSON and Blob payloads', async () => {
    expect(extractHttpError({ error: { error: 'Duplicate name.' } }, 'Fallback')).toBe(
      'Duplicate name.',
    );
    expect(extractHttpError({}, 'Fallback')).toBe('Fallback');

    const blobErr = new HttpErrorResponse({
      status: 400,
      error: new Blob([JSON.stringify({ error: 'Invalid ODS workbook.' })], {
        type: 'application/json',
      }),
    });
    expect(await extractBlobHttpError(blobErr, 'Export failed.')).toBe('Invalid ODS workbook.');
  });

  it('parses RFC 5987 and quoted Content-Disposition filenames', () => {
    expect(
      fileNameFromContentDisposition(
        `attachment; filename*=UTF-8''LuminaVault%202026.ods`,
        'fallback.ods',
      ),
    ).toBe('LuminaVault 2026.ods');
    expect(
      fileNameFromContentDisposition(`attachment; filename="backup.zip"`, 'fallback.zip'),
    ).toBe('backup.zip');
    expect(fileNameFromContentDisposition(null, 'fallback.zip')).toBe('fallback.zip');
  });

  it('builds valid SVG line and closed area paths from data series', () => {
    const bounds = computeChartBounds([100, 200, 150], false);
    expect(bounds.min).toBeLessThan(100);
    expect(bounds.max).toBeGreaterThan(200);

    const paths = buildSvgAreaPaths([100, 200, 150], bounds, 1000, 220, 16, 12);
    expect(paths.linePath.startsWith('M ')).toBe(true);
    expect(paths.areaPath.endsWith('Z')).toBe(true);
    expect(buildSvgAreaPaths([], bounds, 1000, 220, 16, 12)).toEqual({
      linePath: '',
      areaPath: '',
    });
  });
});
