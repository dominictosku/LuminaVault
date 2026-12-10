export interface ChartBounds {
  min: number;
  max: number;
}

export interface SvgAreaPaths {
  linePath: string;
  areaPath: string;
}

export function computeChartBounds(values: readonly number[], includeZero = false): ChartBounds {
  if (values.length === 0) return { min: 0, max: 1 };
  const min = includeZero ? Math.min(...values, 0) : Math.min(...values);
  const max = includeZero ? Math.max(...values, 0) : Math.max(...values);
  if (min === max) return { min: min - 1, max: max + 1 };
  const pad = (max - min) * 0.08;
  return { min: min - pad, max: max + pad };
}

export function buildSvgAreaPaths(
  values: readonly number[],
  bounds: ChartBounds,
  width: number,
  height: number,
  padX: number,
  padY: number,
): SvgAreaPaths {
  if (values.length === 0) return { linePath: '', areaPath: '' };
  const spanX = width - padX * 2;
  const spanY = height - padY * 2;
  const range = bounds.max - bounds.min || 1;
  const n = values.length;

  const xs = values.map((_, i) => padX + (n === 1 ? spanX / 2 : (i / (n - 1)) * spanX));
  const ys = values.map((v) => padY + spanY - ((v - bounds.min) / range) * spanY);

  const segments = xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`);
  const linePath = segments.join(' ');
  const baselineY = padY + spanY;
  const areaPath = [
    ...segments,
    `L ${xs[xs.length - 1].toFixed(1)} ${baselineY.toFixed(1)}`,
    `L ${xs[0].toFixed(1)} ${baselineY.toFixed(1)}`,
    'Z',
  ].join(' ');

  return { linePath, areaPath };
}
