import type { Paths } from './plot.ts';

const sampleLimit = 1_000_000;
const cellLimit = 262_144;
const coordinateLimit = 2 ** 24;
const stride = 2 ** 26;
const cell = (x: number, y: number) => y * stride + x;

export function reduceStlInk(paths: Paths, penWidth: number): Paths {
  const step = penWidth / 8;
  if (!Number.isFinite(step) || step <= 0 || paths.length < 2 || paths.length > sampleLimit / 4) return paths;
  const origin = paths.find(path => path.length)?.[0];
  if (!origin) return paths;
  const xAt = (x: number) => (x - origin[0]) / step;
  const yAt = (y: number) => (y - origin[1]) / step;
  const order: { index: number; length: number; samples: number }[] = [];
  for (const [index, path] of paths.entries()) {
    let length = 0, samples = 0;
    for (let i = 0; i < path.length; i++) {
      const [x, y] = path[i];
      if (!(Math.abs(xAt(x)) <= coordinateLimit && Math.abs(yAt(y)) <= coordinateLimit)) return paths;
      if (i === 0) continue;
      const [px, py] = path[i - 1];
      const distance = Math.hypot(xAt(x) - xAt(px), yAt(y) - yAt(py));
      length += distance;
      samples += 1 + Math.ceil(distance);
    }
    if (length > 0) order.push({ index, length, samples });
  }
  order.sort((a, b) => b.length - a.length || a.index - b.index);

  const ink = new Set<number>();
  const dropped = new Set<number>();
  const hasInk = (x: number, y: number) => ink.has(cell(Math.round(x), Math.round(y)));
  function visit(path: Paths[number], sample: (x: number, y: number, nx: number, ny: number) => boolean) {
    for (let i = 1; i < path.length; i++) {
      const x = xAt(path[i - 1][0]), y = yAt(path[i - 1][1]);
      const dx = xAt(path[i][0]) - x, dy = yAt(path[i][1]) - y;
      const distance = Math.hypot(dx, dy);
      if (!distance) continue;
      const count = Math.ceil(distance);
      const nx = -2 * dy / distance, ny = 2 * dx / distance;
      for (let j = 0; j <= count; j++) {
        if (!sample(x + dx * (j / count), y + dy * (j / count), nx, ny)) return false;
      }
    }
    return true;
  }

  let remaining = sampleLimit;
  // shortcut: leave unexamined strokes intact when the footprint work budget runs out.
  for (const { index, samples } of order) {
    remaining -= samples;
    if (remaining < 0) break;
    const path = paths[index];
    // Require coverage across the central half of the stroke, not just its centerline.
    if (visit(path, (x, y, nx, ny) => hasInk(x, y) && hasInk(x + nx, y + ny) && hasInk(x - nx, y - ny))) {
      dropped.add(index);
      continue;
    }
    if (!visit(path, (x, y) => {
      // Leave room for rounding probes to cell centers inside the four-cell pen radius.
      const radius = 3.25;
      for (let row = Math.ceil(y - radius); row <= y + radius; row++) {
        const span = Math.sqrt(radius ** 2 - (row - y) ** 2);
        for (let col = Math.ceil(x - span); col <= x + span; col++) ink.add(cell(col, row));
      }
      return ink.size <= cellLimit;
    })) break;
  }
  return dropped.size ? paths.filter((_, index) => !dropped.has(index)) : paths;
}
