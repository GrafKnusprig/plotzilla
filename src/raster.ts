import type { Paths, Point } from './plot.ts';

export type Raster = { width: number; height: number; gray: Float32Array };
export const defaultPenWidth = .5;
const rasterSizeMm = 70, ditherCellsAt100 = 120;
export const minPenWidth = .1, maxPenWidth = 40;
export const validPenWidth = (width: number) => Number.isFinite(width) && width >= minPenWidth && width <= maxPenWidth;
export const ditherAlgorithms = { bayer: 'Bayer dither', 'floyd-steinberg': 'Floyd–Steinberg dither' } as const;
export type DitherAlgorithm = keyof typeof ditherAlgorithms;
export const effects = { 'line-art': 'Line art', dither: 'Dither', outline: 'Outline', 'cross-hatch': 'Cross hatch' } as const;
export type Effect = keyof typeof effects;

const defaultHatchAngles = [0, 90, 45, 135] as const;
export const hatchLayers = [
  ['firstLayer', 'angle', 'hatchCutoff'],
  ['cross', 'crossAngle', 'crossCutoff'],
  ['thirdLayer', 'thirdAngle', 'thirdCutoff'],
  ['fourthLayer', 'fourthAngle', 'fourthCutoff'],
] as const;

// Each tuple is [default, minimum, maximum]. Keep sampling and export sizes bounded.
export const effectLimits = {
  angle: [defaultHatchAngles[0], -180, 180], crossAngle: [defaultHatchAngles[1], 0, 180], spacing: [2.4, .1, 10],
  thirdAngle: [defaultHatchAngles[2], 0, 180], fourthAngle: [defaultHatchAngles[3], 0, 180],
  firstLayer: [1, 0, 1], thirdLayer: [1, 0, 1], fourthLayer: [1, 0, 1], thirdCutoff: [85, 1, 254], fourthCutoff: [55, 1, 254],
  hatchCutoff: [185, 1, 254], crossCutoff: [120, 1, 254], dash: [0, 0, 70],
  gap: [1, .25, 35], mark: [10, 10, 100], cross: [1, 0, 1],
  thresholdSpacing: [0, 0, 10], pixelate: [0, 0, 100], density: [100, 10, 200], secondContour: [0, 0, 1], secondCutoff: [90, 1, 254],
} as const;
export type EffectOptions = { [K in keyof typeof effectLimits]: number };

export function effectOptions(values?: Partial<EffectOptions>): EffectOptions {
  const config = Object.fromEntries((Object.keys(effectLimits) as (keyof EffectOptions)[]).map(key => {
    const [fallback, min, max] = effectLimits[key];
    const value = values?.[key];
    return [key, typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback];
  })) as EffectOptions;
  return hatchLayers.some(([layer]) => config[layer] >= .5) ? config : { ...config, firstLayer: 1 };
}

export function resetHatchCutoffs(config: EffectOptions): EffectOptions {
  const result = { ...config };
  for (const [, , cutoff] of hatchLayers) result[cutoff] = effectLimits[cutoff][0];
  return result;
}

export function resetHatchAngles(config: EffectOptions, advance: boolean) {
  const result = { ...config };
  if (advance) {
    const angle = config.angle + 15;
    result.angle = angle > 180 ? angle - 360 : angle;
    return result;
  }
  const enabled = hatchLayers.filter(([layer]) => config[layer] >= .5);
  const angles = enabled.length === 3 ? [0, 40, 80] : defaultHatchAngles;
  result.angle = 0;
  enabled.forEach(([, angle], index) => { result[angle] = angles[index]; });
  return result;
}

function readRaster(bitmap: ImageBitmap, resolution: number): Raster {
  const canvas = document.createElement('canvas');
  const ratio = resolution / Math.max(bitmap.width, bitmap.height);
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const gray = Float32Array.from({ length: width * height }, (_, i) => data[i * 4] * .2126 + data[i * 4 + 1] * .7152 + data[i * 4 + 2] * .0722);
  return { width, height, gray };
}

export async function importRaster(file: File, resolution = 120): Promise<Raster> {
  const bitmap = await createImageBitmap(file);
  try {
    if (resolution === 0 && bitmap.width * bitmap.height > 2_000_000) throw new Error('Native resolution supports up to 2 million pixels. Resize the source image first.');
    return readRaster(bitmap, resolution || Math.max(bitmap.width, bitmap.height));
  }
  finally { bitmap.close(); }
}

export async function importBitmapRasters(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const raster = readRaster(bitmap, ditherCellsAt100);
    // Keep detail for pen-width sampling.
    const resolution = Math.min(2048, Math.max(bitmap.width, bitmap.height));
    return { raster, thresholdRaster: resolution === 120 ? raster : readRaster(bitmap, resolution) };
  } finally { bitmap.close(); }
}

const bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

export function bayerDot(x: number, y: number, gray: number, darkness: number) {
  const threshold = (bayer[y % 4][x % 4] + .5) * 16 + darkness - 150;
  return gray < Math.min(255, Math.max(0, threshold));
}

export function sampleRaster({ width, height, gray }: Raster, x: number, y: number) {
  const sx = Math.max(0, Math.min(width - 1, x - .5));
  const sy = Math.max(0, Math.min(height - 1, y - .5));
  const left = Math.floor(sx), top = Math.floor(sy);
  const right = Math.min(left + 1, width - 1), bottom = Math.min(top + 1, height - 1);
  const fx = sx - left, fy = sy - top;
  return (gray[top * width + left] * (1 - fx) + gray[top * width + right] * fx) * (1 - fy)
    + (gray[bottom * width + left] * (1 - fx) + gray[bottom * width + right] * fx) * fy;
}

export function hatchPaths(halfW: number, halfH: number, sampleStep: number, config: EffectOptions, marked: (x: number, y: number, threshold: number, first: boolean) => boolean): Paths {
  const paths: Point[][] = [];
  let samples = 0;
  const tooDense = () => new Error('Cross hatch is too dense. Increase line spacing or reduce artwork size.');
  function hatch(angle: number, threshold: number, first: boolean) {
    const radians = angle * Math.PI / 180;
    const dx = Math.cos(radians), dy = Math.sin(radians);
    const extent = Math.floor((halfW * Math.abs(dy) + halfH * Math.abs(dx)) / config.spacing);
    if (!Number.isFinite(extent) || extent > 100_000) throw tooDense();
    for (let index = -extent; index <= extent; index++) {
      const offset = index * config.spacing, ox = -dy * offset, oy = dx * offset;
      let lo = -Infinity, hi = Infinity;
      for (const [origin, direction, edge] of [[ox, dx, halfW], [oy, dy, halfH]]) {
        if (Math.abs(direction) < 1e-10) {
          if (Math.abs(origin) > edge) hi = -Infinity;
        } else {
          const a = (-edge - origin) / direction, b = (edge - origin) / direction;
          lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
        }
      }
      if (!(hi > lo)) continue;
      const at = (t: number): Point => [ox + dx * t, oy + dy * t];
      const emit = (a: number, b: number) => {
        if (b - a < .001) return;
        if (paths.length >= 100_000) throw tooDense();
        paths.push([at(a), at(b)]);
      };
      function stroke(a: number, b: number) {
        if (!config.dash) return emit(a, b);
        const period = config.dash + config.gap;
        for (let t = lo + Math.floor((a - lo) / period) * period; t < b; t += period) {
          emit(Math.max(a, t), Math.min(b, t + config.dash));
        }
      }
      const count = Math.ceil((hi - lo) / sampleStep);
      samples += count;
      if (samples > 16_000_000) throw tooDense();
      const step = (hi - lo) / count;
      let start: number | undefined;
      for (let i = 0; i < count; i++) {
        const t = lo + i * step;
        const [x, y] = at(t + step / 2);
        if (marked(x, y, threshold, first)) start ??= t;
        else if (start !== undefined) { stroke(start, t); start = undefined; }
      }
      if (start !== undefined) stroke(start, hi);
    }
  }
  const usedAngles = new Set<number>();
  for (const [enabled, angle, cutoff] of hatchLayers) {
    const offset = angle === 'angle' ? 0 : config[angle];
    const direction = offset % 180;
    if (config[enabled] < .5 || usedAngles.has(direction)) continue;
    usedAngles.add(direction);
    hatch(config.angle + offset, config[cutoff], enabled === 'firstLayer');
  }
  return paths;
}

function runs(paths: Point[][], rows: number, cols: number, marked: (x: number, y: number) => boolean, at: (x: number, y: number) => Point, mark = 100) {
  for (let y = 0; y < rows; y++) {
    let start = -1;
    for (let x = 0; x <= cols; x++) {
      if (x < cols && marked(x, y)) {
        if (mark < 100) paths.push([at(x + .5 - mark / 200, y + .5), at(x + .5 + mark / 200, y + .5)]);
        else if (start < 0) start = x;
      } else if (start >= 0) {
        paths.push([at(start, y + .5), at(x, y + .5)]);
        start = -1;
      }
    }
  }
}

export function rasterPaths({ width, height, gray }: Raster, effect: Effect, cutoff = 150, options?: Partial<EffectOptions>, { lineThickness = defaultPenWidth, scale = 1, algorithm = 'bayer' as DitherAlgorithm } = {}): Paths {
  const config = effectOptions(options);
  const paths: Point[][] = [];
  const mm = rasterSizeMm / Math.max(width, height);
  const point = (x: number, y: number): Point => [(x - width / 2) * mm, (height / 2 - y) * mm];
  const pixel = (x: number, y: number) => gray[y * width + x];
  const source = { width, height, gray };
  const sampleAt = (x: number, y: number) => sampleRaster(source, x, y);
  function contour(threshold: number) {
    // Trace an iso-luminance contour using marching squares on a white border.
    const sample = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? 255 : pixel(x, y);
    const level = Math.max(.001, threshold - .001);
    const segments = new Map<string, { point: Point; neighbors: Set<string> }>();
    const edge = (x: number, y: number, dx: number, dy: number, a: number, b: number) => {
      const key = `${x},${y},${dx}`;
      if (!segments.has(key)) {
        const t = (level - a) / (b - a);
        segments.set(key, { point: point(x + .5 + t * dx, y + .5 + t * dy), neighbors: new Set() });
      }
      return key;
    };
    const connect = (a: string, b: string) => {
      segments.get(a)!.neighbors.add(b);
      segments.get(b)!.neighbors.add(a);
    };
    for (let y = -1; y < height; y++) for (let x = -1; x < width; x++) {
      const a = sample(x, y), b = sample(x + 1, y), c = sample(x + 1, y + 1), d = sample(x, y + 1);
      const crosses = (u: number, v: number) => (u < level) !== (v < level);
      const keys = [crosses(a, b) && edge(x, y, 1, 0, a, b), crosses(b, c) && edge(x + 1, y, 0, 1, b, c),
        crosses(d, c) && edge(x, y + 1, 1, 0, d, c), crosses(a, d) && edge(x, y, 0, 1, a, d)].filter((key): key is string => key !== false);
      if (keys.length === 2) connect(keys[0], keys[1]);
      if (keys.length === 4) {
        const aroundA = (a < level) !== ((a + b + c + d) / 4 < level);
        connect(keys[0], keys[aroundA ? 3 : 1]);
        connect(keys[2], keys[aroundA ? 1 : 3]);
      }
    }
    for (const [key, node] of segments) {
      if (!node.neighbors.size) continue;
      const path = [node.point];
      let current = key;
      while (true) {
        const currentNode = segments.get(current)!;
        const next = currentNode.neighbors.values().next().value;
        if (next === undefined) break;
        currentNode.neighbors.delete(next);
        const nextNode = segments.get(next)!;
        nextNode.neighbors.delete(current);
        path.push(nextNode.point);
        current = next;
      }
      paths.push(path);
    }
  }
  if (effect === 'outline') {
    contour(cutoff);
    if (config.secondContour >= .5 && config.secondCutoff !== cutoff) contour(config.secondCutoff);
  } else if (effect === 'cross-hatch') {
    const halfW = width * mm / 2, halfH = height * mm / 2;
    const hatch = { ...config, spacing: config.spacing / scale, dash: config.dash / scale, gap: config.gap / scale };
    return hatchPaths(halfW, halfH, mm / 2, hatch, (x, y, threshold) => {
      const col = Math.min(width - 1, Math.max(0, Math.floor((x + halfW) / mm)));
      const row = Math.min(height - 1, Math.max(0, Math.floor((halfH - y) / mm)));
      return pixel(col, row) < threshold;
    });
  } else if (effect === 'line-art') {
    const step = Math.max(minPenWidth, config.thresholdSpacing || Math.min(lineThickness, effectLimits.thresholdSpacing[2])) / scale / mm;
    const cell = lineThickness * (1 + config.pixelate / 10) / scale / mm;
    const rows = Math.max(1, Math.ceil(height / step - 1e-9));
    const cols = Math.max(1, Math.ceil(width / cell - 1e-9));
    const maxStrokes = 100_000;
    const tooDense = () => new Error('Threshold fill is too dense. Increase line spacing or pixelation, or reduce artwork size.');
    if (!Number.isFinite(step) || step <= 0 || !Number.isFinite(cell) || cell <= 0 || rows > maxStrokes || rows * cols > 16_000_000) throw tooDense();
    const first = (height - (rows - 1) * step) / 2;
    const columnEdge = (x: number) => Math.min(width, x * cell);
    const at = (x: number, y: number) => point(columnEdge(x), first + (y - .5) * step);
    const threshold = Math.min(255, Math.max(0, cutoff));
    const mask = new Uint8Array(cols);
    let lastCellRow = -1;
    runs(paths, rows, cols, (x, y) => {
      if (x === 0) {
        if (paths.length > maxStrokes) throw tooDense();
        const cellRow = Math.floor((first + y * step) / cell);
        if (cellRow !== lastCellRow) {
          const sy = (cellRow * cell + Math.min(height, (cellRow + 1) * cell)) / 2;
          for (let col = 0; col < cols; col++) mask[col] = Number(sampleAt((columnEdge(col) + columnEdge(col + 1)) / 2, sy) < threshold);
          lastCellRow = cellRow;
        }
      }
      return mask[x] === 1;
    }, at);
    if (paths.length > maxStrokes) throw tooDense();
  } else {
    return ditherPaths(width, height, mm * scale, algorithm, cutoff, config, sampleAt, point);
  }
  return paths;
}

export function ditherPaths(width: number, height: number, plotMmPerUnit: number, algorithm: DitherAlgorithm, cutoff: number,
  { density, mark }: Pick<EffectOptions, 'density' | 'mark'>, sampleAt: (x: number, y: number) => number, point: (x: number, y: number) => Point): Paths {
  const paths: Point[][] = [];
  const cell = rasterSizeMm / (ditherCellsAt100 * density / 100) / plotMmPerUnit;
  const cols = Math.max(1, Math.ceil(width / cell - 1e-9));
  const rows = Math.max(1, Math.ceil(height / cell - 1e-9));
  if (!Number.isFinite(cell) || cell <= 0 || cols * rows > 1_000_000) throw new Error('Dither grid is too dense. Lower density or reduce artwork size.');
  const gridX = (x: number) => width / 2 + (x - cols / 2) * cell;
  const gridY = (y: number) => height / 2 + (y - rows / 2) * cell;
  const at = (x: number, y: number) => point(Math.max(0, Math.min(width, gridX(x))), gridY(y));
  const sample = (x: number, y: number) => sampleAt(gridX(x + .5), gridY(y + .5));
  if (algorithm === 'floyd-steinberg') {
    // Error diffusion preserves average tone, so adjust the input rather than the quantization cutoff.
    const gamma = 2 ** ((cutoff - 150) / 75);
    const work = Float32Array.from({ length: cols * rows }, (_, i) => {
      const value = sample(i % cols, Math.floor(i / cols));
      return gamma === 1 ? value : 255 * (value / 255) ** gamma;
    });
    const add = (x: number, y: number, error: number) => {
      // Missing samples are NaN, so they neither receive usable error nor emit marks.
      if (x >= 0 && x < cols && y < rows) work[y * cols + x] += error;
    };
    runs(paths, rows, cols, (x, y) => {
      const value = work[y * cols + x];
      if (Number.isNaN(value)) return false;
      const dark = value < 128;
      const error = (value - (dark ? 0 : 255)) / 16;
      add(x + 1, y, error * 7);
      add(x - 1, y + 1, error * 3);
      add(x, y + 1, error * 5);
      add(x + 1, y + 1, error);
      return dark;
    }, at, mark);
  } else {
    runs(paths, rows, cols, (x, y) => bayerDot(x, y, sample(x, y), cutoff), at, mark);
  }
  return paths;
}
