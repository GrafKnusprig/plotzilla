export type Point = readonly [number, number];
export type Paths = readonly (readonly Point[])[];
export type Settings = {
  width: number; height: number; x: number; y: number;
  offsetX: number; offsetY: number; up: number; down: number;
  drawFeed: number; travelFeed: number; zFeed: number;
};

export const presets = {
  'Universal G-Code': [200, 200],
  'Ender 3 Pro': [220, 220],
  'Ender 3 Max Neo': [300, 300],
} as const;

export const sample: Paths = Array.from({ length: 10 }, (_, ring) =>
  Array.from({ length: 181 }, (_, i): Point => {
    const angle = i * Math.PI / 90;
    const radius = 8 + ring * 3.8 + 5 * Math.cos(angle * 5 + ring * 0.25);
    return [50 + radius * Math.cos(angle), 50 + radius * Math.sin(angle)];
  }),
);

const round = (n: number) => Number(n.toFixed(3));

export function bounds(paths: Paths) {
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const path of paths) for (const [x, y] of path) {
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  return { left, bottom, right, top };
}

export function dragRotation(angle: number, before: Point, after: Point, snap: boolean) {
  const step = Math.PI / 12;
  const next = angle + Math.atan2(after[1], after[0]) - Math.atan2(before[1], before[0]);
  return snap ? Math.round(next / step) * step : next;
}

export function transform(paths: Paths, x: number, y: number, scale: number, angle: number): Paths {
  const cos = Math.cos(angle) * scale, sin = Math.sin(angle) * scale;
  return paths.map(path => path.map(([px, py]) => [x + px * cos - py * sin, y + px * sin + py * cos]));
}

export function previewBatches(paths: Paths) {
  const batches: string[] = [];
  let batch = '', count = 0;
  for (const path of paths) {
    batch += path.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(3)} ${(-y).toFixed(3)}`).join('');
    count += path.length;
    if (count >= 4096) { batches.push(batch); batch = ''; count = 0; }
  }
  if (batch) batches.push(batch);
  return batches;
}

export const defaultStartGcode = 'G91\nG0 Z20 F300\nG90\nG28';

export function reachableArea(s: Pick<Settings, 'width' | 'height' | 'offsetX' | 'offsetY'>) {
  return {
    left: Math.max(0, s.offsetX), right: Math.min(s.width, s.width + s.offsetX),
    bottom: Math.max(0, s.offsetY), top: Math.min(s.height, s.height + s.offsetY),
  };
}

function machinePoint([x, y]: Point, s: Settings): Point {
  return [round(x - s.offsetX), round(y - s.offsetY)];
}

function dynamicStroke(lines: string[] | undefined, path: readonly Point[], feed: number) {
  const lengths = path.slice(1).map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const ramp = total >= 1 ? Math.min(6, total / 2) : 0;
  const count = ramp ? Math.max(2, Math.ceil(ramp)) : 0;
  const leading = Array.from({ length: count }, (_, i) => ramp * (i + 1) / count);
  const trailing = leading.map(distance => total - distance).reverse();
  const samples = [...leading, ...trailing];
  let sample = 0, distance = 0, lastDistance = 0, last = path[0], lastFeed = 0, seconds = 0;
  function emit(x: number, y: number, at: number) {
    const point = [round(x), round(y)] as const;
    if (point[0] === last[0] && point[1] === last[1]) return;
    // Sample the continuous speed curve at the midpoint of each emitted move.
    const midpoint = (lastDistance + at) / 2;
    const t = ramp ? Math.min(1, midpoint / ramp, (total - midpoint) / ramp) : 0;
    const speed = Math.max(.001, round(feed * (.4 + .6 * t * t * (3 - 2 * t))));
    seconds += 60 * Math.hypot(point[0] - last[0], point[1] - last[1]) / speed;
    lines?.push(`G1 X${point[0]} Y${point[1]}${speed !== lastFeed ? ` F${speed}` : ''}`);
    last = point;
    lastDistance = at;
    lastFeed = speed;
  }
  for (const [i, length] of lengths.entries()) {
    const [x, y] = path[i], [nx, ny] = path[i + 1];
    if (length === 0) continue;
    const end = distance + length;
    while (sample < samples.length && samples[sample] <= end) {
      const at = samples[sample++];
      const fraction = (at - distance) / length;
      emit(x + (nx - x) * fraction, y + (ny - y) * fraction, at);
    }
    emit(nx, ny, end);
    distance = end;
  }
  return seconds;
}

export function preparePlot(source: Paths, s: Settings, start?: Point, pause = false, snippets = { start: defaultStartGcode, end: '' }, dynamicPen = false, endpointDwells = false, dwellMin = 100, dwellMax = dwellMin, includeGcode = true) {
  if (dynamicPen && endpointDwells && (!Number.isInteger(dwellMin) || !Number.isInteger(dwellMax) || dwellMin < 1 || dwellMax > 10000 || dwellMin > dwellMax)) {
    throw new Error('Endpoint dwell needs whole numbers from 1 to 10,000 ms, with minimum no greater than maximum.');
  }
  if (Object.values(s).some(n => !Number.isFinite(n))) throw new Error('Fill in every machine setting.');
  if (s.width <= 0 || s.height <= 0) throw new Error('Bed dimensions must be positive.');
  const up = round(s.up), down = round(s.down);
  if (s.down < 0 || up <= down) throw new Error('Pen-up Z must be higher than pen-down Z (at 0.001 mm precision), and pen-down Z cannot be negative.');
  if ([s.drawFeed, s.travelFeed, s.zFeed].some(n => round(n) <= 0)) throw new Error('Feed rates must be positive (at 0.001 mm precision).');

  const area = reachableArea(s);
  function withinReach([x, y]: Point) {
    const [mx, my] = machinePoint([x, y], s);
    return x >= area.left && x <= area.right && y >= area.bottom && y <= area.top && mx >= 0 && mx <= s.width && my >= 0 && my <= s.height;
  }
  const penPaths = source.filter(path => path.length >= 2).map(path => path.map(([x, y]): Point => [x + s.x, y + s.y]));
  if (!penPaths.length) throw new Error('There are no paths to draw.');
  if (penPaths.some(path => path.some(point => !withinReach(point)))) {
    throw new Error('The drawing exceeds the reachable plot area. Adjust placement, offsets, or dimensions.');
  }
  const paths = penPaths.map(path => path.map(point => machinePoint(point, s)));

  const lines = includeGcode ? ['; Plotzilla', 'G21', 'G90'] : undefined;
  if (snippets.start.trim()) lines?.push('; Custom start G-code', snippets.start.trim());
  const travelFeed = round(s.travelFeed), drawFeed = round(s.drawFeed), zFeed = round(s.zFeed);
  let seconds = 0, previous: Point | undefined;
  lines?.push('G21', 'G90', `G0 Z${up} F${zFeed}`);
  if (start) {
    if (!withinReach(start)) throw new Error('The start point must be inside the reachable plot area.');
    previous = machinePoint(start, s);
    lines?.push(`G0 X${previous[0]} Y${previous[1]} F${travelFeed}`);
  }
  if (pause) {
    if (!start) throw new Error('Choose a start point before enabling pause.');
    lines?.push('M0');
  }
  for (const [index, path] of paths.entries()) {
    const [x, y] = path[0];
    if (previous) seconds += 60 * Math.hypot(x - previous[0], y - previous[1]) / travelFeed;
    seconds += 120 * (up - down) / zFeed;
    lines?.push(`G0 X${x} Y${y} F${travelFeed}`, `G1 Z${down} F${zFeed}`);
    if (dynamicPen) {
      seconds += dynamicStroke(lines, path, s.drawFeed);
      if (endpointDwells) {
        // Vary dwell by stroke index so re-exporting the same job gives identical G-code.
        const fraction = ((index + 1) * 0.618033988749895) % 1;
        const ms = dwellMin + Math.floor(fraction * (dwellMax - dwellMin + 1));
        seconds += ms / 1000;
        lines?.push(`G4 P${ms}`);
      }
    } else {
      for (let i = 1; i < path.length; i++) {
        const [px, py] = path[i];
        seconds += 60 * Math.hypot(px - path[i - 1][0], py - path[i - 1][1]) / drawFeed;
        lines?.push(`G1 X${px} Y${py}${i === 1 ? ` F${drawFeed}` : ''}`);
      }
    }
    previous = path[path.length - 1];
    lines?.push(`G0 Z${up} F${zFeed}`);
  }
  if (snippets.end.trim()) lines?.push('; Custom end G-code', snippets.end.trim());
  return { paths, gcode: lines ? `${lines.join('\n')}\n` : '', seconds };
}
