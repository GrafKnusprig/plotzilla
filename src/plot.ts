export type Point = readonly [number, number];
export type Paths = readonly (readonly Point[])[];
export type Settings = {
  width: number; height: number; x: number; y: number;
  offsetX: number; offsetY: number; up: number; down: number;
  drawFeed: number; travelFeed: number; zFeed: number;
};

export const presets = {
  'Custom': [200, 200],
  'Ender 3 Pro': [220, 220],
  'Ender 3 Max Neo': [300, 300],
  'Creality Ender-3 V3 SE': [220, 220],
  'Prusa MK4S': [250, 210],
  'Prusa MINI+': [180, 180],
  'Bambu Lab A1': [256, 256],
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

export type CropRect = ReturnType<typeof bounds>;

export function resizeCrop(rect: CropRect, limits: CropRect, corner: number, [dx, dy]: Point, centered: boolean): CropRect {
  function edges(low: number, high: number, min: number, max: number, delta: number, upper: boolean) {
    const gap = Math.min(.001, high - low);
    if (centered) {
      const half = (high - low) / 2, mid = (low + high) / 2;
      const limit = Math.max(half, Math.min(mid - min, max - mid));
      const size = Math.max(gap / 2, Math.min(limit, half + (upper ? delta : -delta)));
      return [mid - size, mid + size];
    }
    return upper ? [low, Math.max(low + gap, Math.min(Math.max(max, high), high + delta))]
      : [Math.min(high - gap, Math.max(Math.min(min, low), low + delta)), high];
  }
  const [left, right] = edges(rect.left, rect.right, limits.left, limits.right, dx, corner === 1 || corner === 2);
  const [bottom, top] = edges(rect.bottom, rect.top, limits.bottom, limits.top, dy, corner >= 2);
  return { left, right, bottom, top };
}

export function clipPaths(paths: Paths, { left, right, bottom, top }: CropRect): Paths {
  const clipped: (readonly Point[])[] = [];
  const inside = ([x, y]: Point) => x >= left && x <= right && y >= bottom && y <= top;
  for (const path of paths) {
    if (path.length < 2) continue;
    if (path.every(inside)) { clipped.push(path); continue; }
    let run: Point[] | undefined;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      let lo = 0, hi = 1;
      // Intersect the segment's parameter interval with the four crop edges.
      for (const [direction, distance] of [[-dx, a[0] - left], [dx, right - a[0]], [-dy, a[1] - bottom], [dy, top - a[1]]]) {
        if (direction < 0) lo = Math.max(lo, distance / direction);
        else if (direction > 0) hi = Math.min(hi, distance / direction);
        else if (distance < 0) { hi = -1; break; }
      }
      if (hi <= lo) { run = undefined; continue; }
      const start: Point = lo === 0 ? a : [a[0] + dx * lo, a[1] + dy * lo];
      const end: Point = hi === 1 ? b : [a[0] + dx * hi, a[1] + dy * hi];
      if (!run || lo > 0) { run = [start]; clipped.push(run); }
      run.push(end);
      if (hi < 1) run = undefined;
    }
  }
  return clipped;
}

export function nextIncrement(value: number, step: number, direction: number) {
  const units = value / step;
  const nearest = Math.round(units);
  const position = Math.abs(units - nearest) < 1e-9 ? nearest : units;
  return (direction > 0 ? Math.floor(position) + 1 : Math.ceil(position) - 1) * step;
}

export function drawShape(tool: 'Line' | 'Rectangle', [x, y]: Point, [endX, endY]: Point, snap: boolean): readonly Point[] {
  let dx = endX - x, dy = endY - y;
  if (snap && tool === 'Line') {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    if (angle % 4 === 0) dy = 0;
    else if (angle % 2 === 0) dx = 0;
    else {
      const side = Math.min(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx) * side;
      dy = Math.sign(dy) * side;
    }
  } else if (snap) {
    const side = Math.min(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx) * side;
    dy = Math.sign(dy) * side;
  }
  if (tool === 'Line') return dx || dy ? [[x, y], [x + dx, y + dy]] : [];
  return dx && dy ? [[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy], [x, y]] : [];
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

export const gcodeFlavors = {
  Marlin: { start: defaultStartGcode, pause: 'M0', dwellDivisor: 1, setMillimeters: true, travel: 'G0', end: '' },
  Klipper: { start: 'G28', pause: 'PAUSE', dwellDivisor: 1, setMillimeters: false, travel: 'G1', end: '' },
  RepRapFirmware: { start: 'G28', pause: 'M25', dwellDivisor: 1, setMillimeters: true, travel: 'G1', end: '' },
  Grbl: { start: '', pause: 'M0', dwellDivisor: 1000, setMillimeters: true, travel: 'G1', end: '' },
  LinuxCNC: { start: '', pause: 'M0', dwellDivisor: 1000, setMillimeters: true, travel: 'G1', end: 'M2' },
} as const;
export type GcodeFlavor = keyof typeof gcodeFlavors;

export function reachableArea(s: Pick<Settings, 'width' | 'height' | 'offsetX' | 'offsetY'>) {
  return {
    left: Math.max(0, s.offsetX), right: Math.min(s.width, s.width + s.offsetX),
    bottom: Math.max(0, s.offsetY), top: Math.min(s.height, s.height + s.offsetY),
  };
}

function machinePoint([x, y]: Point, s: Settings): Point {
  return [round(x - s.offsetX), round(y - s.offsetY)];
}

// Estimator defaults, not settings sent to the firmware.
const xyAcceleration = 500, zAcceleration = 100, junctionDeviation = .02;

function moveSeconds(length: number, speed: number, acceleration: number, entry = 0, exit = 0) {
  const peak = Math.min(speed, Math.sqrt(acceleration * length + (entry ** 2 + exit ** 2) / 2));
  const rampDistance = (2 * peak ** 2 - entry ** 2 - exit ** 2) / (2 * acceleration);
  return (2 * peak - entry - exit) / acceleration + Math.max(0, length - rampDistance) / speed;
}

type DrawMove = { length: number; speed: number; ux: number; uy: number };

function strokeTimer() {
  const moves: DrawMove[] = [];
  return {
    add(from: Point, x: number, y: number, feed: number) {
      const dx = x - from[0], dy = y - from[1], length = Math.hypot(dx, dy);
      if (length) moves.push({ length, speed: feed / 60, ux: dx / length, uy: dy / length });
    },
    seconds() {
      // Look ahead through a stroke so subdividing a straight line doesn't add artificial stops.
      const speeds = new Float64Array(moves.length + 1);
      for (let i = 1; i < moves.length; i++) {
        const a = moves[i - 1], b = moves[i];
        const cosine = Math.sqrt(Math.min(1, Math.max(0, (1 + a.ux * b.ux + a.uy * b.uy) / 2)));
        const corner = cosine === 1 ? Infinity : Math.sqrt(xyAcceleration * junctionDeviation * cosine / (1 - cosine));
        speeds[i] = Math.min(a.speed, b.speed, corner, Math.sqrt(speeds[i - 1] ** 2 + 2 * xyAcceleration * a.length));
      }
      let seconds = 0;
      for (let i = moves.length - 1; i >= 0; i--) {
        const { length, speed } = moves[i];
        speeds[i] = Math.min(speeds[i], Math.sqrt(speeds[i + 1] ** 2 + 2 * xyAcceleration * length));
        seconds += moveSeconds(length, speed, xyAcceleration, speeds[i], speeds[i + 1]);
      }
      return seconds;
    },
  };
}

function dynamicStroke(lines: string[] | undefined, path: readonly Point[], feed: number, timer: ReturnType<typeof strokeTimer>) {
  const lengths = path.slice(1).map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const ramp = total >= 1 ? Math.min(6, total / 2) : 0;
  const count = ramp ? Math.max(2, Math.ceil(ramp)) : 0;
  const leading = Array.from({ length: count }, (_, i) => ramp * (i + 1) / count);
  const trailing = leading.map(distance => total - distance).reverse();
  const samples = [...leading, ...trailing];
  let sample = 0, distance = 0, lastDistance = 0, last = path[0], lastFeed = 0;
  function emit(x: number, y: number, at: number) {
    const point = [round(x), round(y)] as const;
    if (point[0] === last[0] && point[1] === last[1]) return;
    // Sample the continuous speed curve at the midpoint of each emitted move.
    const midpoint = (lastDistance + at) / 2;
    const t = ramp ? Math.min(1, midpoint / ramp, (total - midpoint) / ramp) : 0;
    const speed = Math.max(.001, round(feed * (.4 + .6 * t * t * (3 - 2 * t))));
    timer.add(last, point[0], point[1], speed);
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
}

function optimizeStrokeOrder<T extends Point[]>(paths: T[], start?: Point): Point[][] {
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const end = (path: Point[]) => path[path.length - 1];
  const ordered: Point[][] = start ? [] : paths.slice(0, 1);
  let current = start ?? end(paths[0]);
  let travel = 0;
  // shortcut: bounded groups keep dense jobs fast; use a spatial index if global search is needed.
  for (let offset = ordered.length; offset < paths.length; offset += 256) {
    const pending = paths.slice(offset, offset + 256);
    while (pending.length) {
      let best = 0, nearest = Infinity, reverse = false;
      for (let i = 0; i < pending.length; i++) {
        const path = pending[i], forward = distance(current, path[0]), backward = distance(current, end(path));
        const cost = Math.min(forward, backward);
        if (cost < nearest) { best = i; nearest = cost; reverse = backward < forward; }
      }
      const [path] = pending.splice(best, 1);
      ordered.push(reverse ? path.slice().reverse() : path);
      current = reverse ? path[0] : end(path);
      travel += nearest;
    }
  }
  let baseline = start ? distance(start, paths[0][0]) : 0;
  for (let i = 1; i < paths.length; i++) baseline += distance(end(paths[i - 1]), paths[i][0]);
  return travel < baseline ? ordered : paths;
}

export function preparePlot(source: Paths, s: Settings, start?: Point, pause = false, snippets?: { start: string; end: string }, dynamicPen = false, endpointDwells = false, dwellMin = 100, dwellMax = dwellMin, includeGcode = true, flavor: GcodeFlavor = 'Marlin', liftWhileTraveling = false, lowerWhileTraveling = false, optimizeTravel = false) {
  const dialect = gcodeFlavors[flavor];
  const { start: startCode, end: endCode } = snippets ?? { start: dialect.start, end: '' };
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
  const machinePaths = penPaths.map(path => path.map(point => machinePoint(point, s)));
  if (start && !withinReach(start)) throw new Error('The start point must be inside the reachable plot area.');
  const paths = optimizeTravel ? optimizeStrokeOrder(machinePaths, start && machinePoint(start, s)) : machinePaths;

  const modes = dialect.setMillimeters ? ['G21', 'G90'] : ['G90'];
  const lines = includeGcode ? ['; Plotzilla', ...modes] : undefined;
  if (startCode.trim()) lines?.push('; Custom start G-code', startCode.trim());
  const travelFeed = round(s.travelFeed), drawFeed = round(s.drawFeed), zFeed = round(s.zFeed);
  let seconds = 0, previous: Point | undefined;
  lines?.push(...modes, `${dialect.travel} Z${up} F${zFeed}`);
  if (start) {
    previous = machinePoint(start, s);
    lines?.push(`${dialect.travel} X${previous[0]} Y${previous[1]} F${travelFeed}`);
  }
  if (pause) {
    if (!start) throw new Error('Choose a start point before enabling pause.');
    lines?.push(dialect.pause);
  }
  let arrivedDuringLift = false, alreadyLowered = false;
  const lift = up - down;
  const zSeconds = moveSeconds(lift, zFeed / 60, zAcceleration);
  for (const [index, path] of paths.entries()) {
    const [x, y] = path[0];
    if (!arrivedDuringLift) {
      if (previous) seconds += moveSeconds(Math.hypot(x - previous[0], y - previous[1]), travelFeed / 60, xyAcceleration);
      lines?.push(`${dialect.travel} X${x} Y${y} F${travelFeed}`);
    }
    if (!alreadyLowered) {
      seconds += zSeconds;
      lines?.push(`G1 Z${down} F${zFeed}`);
    }
    const timer = strokeTimer();
    if (dynamicPen) {
      dynamicStroke(lines, path, s.drawFeed, timer);
      if (endpointDwells) {
        // Vary dwell by stroke index so re-exporting the same job gives identical G-code.
        const fraction = ((index + 1) * 0.618033988749895) % 1;
        const ms = dwellMin + Math.floor(fraction * (dwellMax - dwellMin + 1));
        seconds += ms / 1000;
        lines?.push(`G4 P${ms / dialect.dwellDivisor}`);
      }
    } else {
      for (let i = 1; i < path.length; i++) {
        const [px, py] = path[i];
        timer.add(path[i - 1], px, py, drawFeed);
        lines?.push(`G1 X${px} Y${py}${i === 1 ? ` F${drawFeed}` : ''}`);
      }
    }
    seconds += timer.seconds();
    previous = path[path.length - 1];
    const next = paths[index + 1]?.[0];
    const from = previous;
    const travels = !!next && (next[0] !== from[0] || next[1] !== from[1]);
    alreadyLowered = travels && lowerWhileTraveling;
    arrivedDuringLift = travels && (liftWhileTraveling || lowerWhileTraveling);
    const midpoint: Point | undefined = next && alreadyLowered && liftWhileTraveling
      ? [round((from[0] + next[0]) / 2), round((from[1] + next[1]) / 2)] : undefined;
    function combined(a: Point, b: Point, z: number) {
      const xy = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!xy) {
        lines?.push(`G1 Z${z} F${zFeed}`);
        seconds += zSeconds;
        return;
      }
      // Limit the XY and Z components of the coordinated move to their configured feeds.
      const feed = Math.max(.001, Math.floor(1000 * Math.hypot(xy, lift) * Math.min(travelFeed / xy, zFeed / lift)) / 1000);
      lines?.push(`G1 X${b[0]} Y${b[1]} Z${z} F${feed}`);
      seconds += Math.max(moveSeconds(xy, feed * xy / Math.hypot(xy, lift) / 60, xyAcceleration), moveSeconds(lift, feed * lift / Math.hypot(xy, lift) / 60, zAcceleration));
    }
    if (next && travels && liftWhileTraveling) combined(from, midpoint ?? next, up);
    else {
      seconds += zSeconds;
      lines?.push(`${dialect.travel} Z${up} F${zFeed}`);
    }
    if (next && alreadyLowered) combined(midpoint ?? from, next, down);
  }
  if (endCode.trim()) lines?.push('; Custom end G-code', endCode.trim());
  if (dialect.end) lines?.push(dialect.end);
  return { paths, gcode: lines ? `${lines.join('\n')}\n` : '', seconds };
}
