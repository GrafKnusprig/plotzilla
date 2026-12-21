import type { Paths, Point } from './plot.ts';

export type Raster = { width: number; height: number; gray: Float32Array };
export const effects = ['Threshold', 'Bayer dither', 'Floyd–Steinberg dither', 'Line art', 'Cross hatch'] as const;
export type Effect = typeof effects[number];

// Each tuple is [default, minimum, maximum]. Keep sampling and export sizes bounded.
export const effectLimits = {
  angle: [0, -180, 180], crossAngle: [90, 0, 180], spacing: [2.4, .5, 35],
  hatchCutoff: [185, 1, 254], crossCutoff: [120, 1, 254], dash: [0, 0, 70],
  gap: [1, .25, 35], mark: [100, 10, 100], cross: [1, 0, 1],
} as const;
export type EffectOptions = { [K in keyof typeof effectLimits]: number };

export function effectOptions(values?: Partial<EffectOptions>): EffectOptions {
  return Object.fromEntries((Object.keys(effectLimits) as (keyof EffectOptions)[]).map(key => {
    const [fallback, min, max] = effectLimits[key];
    const value = values?.[key];
    return [key, typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback];
  })) as EffectOptions;
}

export async function importRaster(file: File, resolution = 120): Promise<Raster> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  // shortcut: fixed sampling resolution until pen width and output size drive sampling.
  const ratio = resolution / Math.max(bitmap.width, bitmap.height);
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  try {
    if (!context) throw new Error('Canvas is unavailable.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
  } finally {
    bitmap.close();
  }
  const { data } = context.getImageData(0, 0, width, height);
  const gray = Float32Array.from({ length: width * height }, (_, i) => data[i * 4] * .2126 + data[i * 4 + 1] * .7152 + data[i * 4 + 2] * .0722);
  return { width, height, gray };
}

const bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

export function rasterPaths({ width, height, gray }: Raster, effect: Effect, cutoff = 150, options?: Partial<EffectOptions>): Paths {
  const config = effectOptions(options);
  const paths: Point[][] = [];
  const mm = 70 / Math.max(width, height);
  const point = (x: number, y: number): Point => [(x - width / 2) * mm, (height / 2 - y) * mm];
  const runs = (rows: number, cols: number, marked: (x: number, y: number) => boolean, at: (x: number, y: number) => Point, mark = 100) => {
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
  };
  const pixel = (x: number, y: number) => gray[y * width + x];
  if (effect === 'Line art') {
    // Trace an iso-luminance contour using marching squares on a white border.
    const sample = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? 255 : pixel(x, y);
    const level = Math.max(.001, cutoff - .001);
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
  } else if (effect === 'Cross hatch') {
    const halfW = width * mm / 2, halfH = height * mm / 2;
    function hatch(angle: number, threshold: number) {
      const radians = angle * Math.PI / 180;
      const dx = Math.cos(radians), dy = Math.sin(radians);
      const extent = Math.floor((halfW * Math.abs(dy) + halfH * Math.abs(dx)) / config.spacing);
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
        const emit = (a: number, b: number) => { if (b - a >= .001) paths.push([at(a), at(b)]); };
        function stroke(a: number, b: number) {
          if (!config.dash) return emit(a, b);
          const period = config.dash + config.gap;
          for (let t = lo + Math.floor((a - lo) / period) * period; t < b; t += period) {
            emit(Math.max(a, t), Math.min(b, t + config.dash));
          }
        }
        const count = Math.ceil((hi - lo) / (mm / 2));
        const step = (hi - lo) / count;
        let start: number | undefined;
        for (let i = 0; i < count; i++) {
          const t = lo + i * step;
          const [x, y] = at(t + step / 2);
          const col = Math.min(width - 1, Math.max(0, Math.floor((x + halfW) / mm)));
          const row = Math.min(height - 1, Math.max(0, Math.floor((halfH - y) / mm)));
          if (pixel(col, row) < threshold) start ??= t;
          else if (start !== undefined) { stroke(start, t); start = undefined; }
        }
        if (start !== undefined) stroke(start, hi);
      }
    }
    hatch(config.angle, config.hatchCutoff);
    if (config.cross >= .5 && config.crossAngle % 180 !== 0) hatch(config.angle + config.crossAngle, config.crossCutoff);
  } else if (effect === 'Floyd–Steinberg dither') {
    const work = gray.slice();
    const add = (x: number, y: number, error: number) => {
      if (x >= 0 && x < width && y < height) work[y * width + x] += error;
    };
    runs(height, width, (x, y) => {
      const value = work[y * width + x], dark = value < Math.min(254, Math.max(1, 128 + cutoff - 150));
      const error = (value - (dark ? 0 : 255)) / 16;
      add(x + 1, y, error * 7);
      add(x - 1, y + 1, error * 3);
      add(x, y + 1, error * 5);
      add(x + 1, y + 1, error);
      return dark;
    }, point, config.mark);
  } else {
    runs(height, width, (x, y) => {
      const threshold = effect === 'Threshold' ? cutoff : (bayer[y % 4][x % 4] + .5) * 16 + cutoff - 150;
      return pixel(x, y) < Math.min(255, Math.max(0, threshold));
    }, point, effect === 'Threshold' ? 100 : config.mark);
  }
  return paths;
}
