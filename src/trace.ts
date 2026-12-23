import ClipperLib from 'clipper-lib';
import { bounds, type Paths, type Point } from './plot.ts';
import { bayerDot, sampleRaster, maxPenWidth, minPenWidth, rasterPaths, validPenWidth, type Raster } from './raster.ts';

// Keep the outline corners while removing points within the pen-width tolerance.
function simplify(path: readonly Point[], tolerance: number): Point[] {
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const pending = [[0, path.length - 1]];
  while (pending.length) {
    const [start, end] = pending.pop()!;
    const [x, y] = path[start];
    const dx = path[end][0] - x, dy = path[end][1] - y, length = dx * dx + dy * dy;
    let farthest = -1, distance = tolerance * tolerance;
    for (let i = start + 1; i < end; i++) {
      const px = path[i][0] - x, py = path[i][1] - y;
      const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
      const square = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (square > distance) { farthest = i; distance = square; }
    }
    if (farthest < 0) continue;
    keep[farthest] = 1;
    pending.push([start, farthest], [farthest, end]);
  }
  return path.filter((_, index) => keep[index]);
}

export const traceModes = { outline: 'Outline', centerline: 'Centerline', dither: 'Dither' } as const;
export type TraceMode = keyof typeof traceModes;

export type TraceOptions = { faint?: number; cleanup?: number; darkness?: number; density?: number; mergeDistance?: number };

function ditheredPaths(raster: Raster, { darkness = 150, density = 100, mergeDistance = 2 }: TraceOptions): Paths {
  const { width, height } = raster;
  const factor = Math.max(.1, Math.min(5, density / 100));
  const cols = Math.max(1, Math.round(width * factor)), rows = Math.max(1, Math.round(height * factor));
  if (cols * rows > 4_000_000) throw new Error('Dither grid is too large. Lower density or turn off native resolution.');
  const mask = new Uint8Array(cols * rows);
  let dots = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (!bayerDot(x, y, sampleRaster(raster, (x + .5) * width / cols, (y + .5) * height / rows), darkness)) continue;
    mask[y * cols + x] = 1;
    if (++dots > 500_000) throw new Error('Dither trace has more than 500,000 dots. Lower darkness or density.');
  }
  const radius = Math.max(1, Math.min(8, mergeDistance));
  const neighbors: { dx: number; dy: number; distance: number }[] = [];
  for (let dy = -Math.floor(radius); dy <= radius; dy++) for (let dx = -Math.floor(radius); dx <= radius; dx++) {
    const distance = Math.hypot(dx, dy);
    if (distance > 0 && distance <= radius) neighbors.push({ dx, dy, distance });
  }
  neighbors.sort((a, b) => a.distance - b.distance);
  const mm = 70 / Math.max(width, height);
  const point = (p: number): Point => [((p % cols + .5) / cols - .5) * width * mm, (.5 - (Math.floor(p / cols) + .5) / rows) * height * mm];
  function extend(seed: number) {
    const points: Point[] = [];
    let p = seed;
    while (true) {
      const x = p % cols, y = Math.floor(p / cols);
      const next = neighbors.find(({ dx, dy }) => x + dx >= 0 && x + dx < cols && y + dy >= 0 && y + dy < rows && mask[p + dy * cols + dx]);
      if (!next) return points;
      p += next.dy * cols + next.dx;
      mask[p] = 0;
      points.push(point(p));
    }
  }
  const paths: Point[][] = [];
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    mask[p] = 0;
    const tail = extend(p).reverse();
    const head = extend(p);
    if (tail.length || head.length) paths.push(tail.concat([point(p)], head));
  }
  if (!paths.length) throw new Error('No connected dither dots. Try increasing merge distance, darkness, or density.');
  return paths;
}

function recoverFaint({ width, height, gray }: Raster, cutoff: number, faint: number): Raster {
  const ink = new Float32Array(gray.length).fill(255);
  const queue = new Int32Array(gray.length);
  let end = 0;
  for (let i = 0; i < gray.length; i++) if (gray[i] < cutoff) { ink[i] = 0; queue[end++] = i; }
  for (let start = 0; start < end; start++) {
    const p = queue[start], x = p % width, y = Math.floor(p / width);
    for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
      for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
        const i = row * width + col;
        if (ink[i] && gray[i] < faint) { ink[i] = 0; queue[end++] = i; }
      }
    }
  }
  return { width, height, gray: ink };
}

function centerlines({ width, height, gray }: Raster, cutoff: number, cleanup: number): Paths {
  const stride = width + 2;
  const mask = new Uint8Array(stride * (height + 2));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    mask[(y + 1) * stride + x + 1] = Number(gray[y * width + x] < cutoff);
  }
  const offsets = [-stride, 1 - stride, 1, 1 + stride, stride, stride - 1, -1, -stride - 1];
  // Zhang–Suen thinning: alternate removal masks, applying each pass simultaneously.
  let changed: boolean;
  do {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      const remove: number[] = [];
      for (let p = stride + 1; p < mask.length - stride; p++) {
        if (!mask[p]) continue;
        let count = 0, transitions = 0;
        for (let i = 0; i < 8; i++) {
          const bit = mask[p + offsets[i]];
          count += bit;
          if (!bit && mask[p + offsets[(i + 1) % 8]]) transitions++;
        }
        if (count < 2 || count > 6 || transitions !== 1) continue;
        const n = mask[p - stride], e = mask[p + 1], s = mask[p + stride], w = mask[p - 1];
        if (pass ? n * e * w || n * s * w : n * e * s || e * s * w) continue;
        remove.push(p);
      }
      for (const p of remove) mask[p] = 0;
      changed ||= remove.length > 0;
    }
  } while (changed);

  const graph = new Map<number, Set<number>>();
  for (let p = stride + 1; p < mask.length - stride; p++) {
    if (!mask[p]) continue;
    graph.set(p, new Set(offsets.flatMap((offset, i) => {
      if (!mask[p + offset]) return [];
      // A diagonal beside an orthogonal connection would add a spurious triangle.
      if (i % 2 && (mask[p + offsets[i - 1]] || mask[p + offsets[(i + 1) % 8]])) return [];
      return [p + offset];
    })));
  }
  const mm = 70 / Math.max(width, height);
  const point = (p: number): Point => [(p % stride - .5 - width / 2) * mm, (height / 2 - Math.floor(p / stride) + .5) * mm];
  const paths: Point[][] = [];
  const junctions = new Set([...graph].filter(([, edges]) => edges.size !== 2).map(([p]) => p));
  const tips = new Set([...junctions].filter(p => graph.get(p)!.size === 1));
  const maxGap = cleanup / 20;
  const ends = new Map<number, Point>();
  function walk(start: number, next: number) {
    const path = [point(start)];
    let p = start;
    while (true) {
      graph.get(p)!.delete(next);
      const edges = graph.get(next)!;
      edges.delete(p);
      path.push(point(next));
      p = next;
      const onward = edges.values().next().value;
      if (junctions.has(p) || onward === undefined) break;
      next = onward;
    }
    if (cleanup && path.length - 1 <= maxGap && (tips.has(start) !== tips.has(p))) return;
    if (tips.has(start)) ends.set(start, path[Math.min(3, path.length - 1)]);
    if (tips.has(p)) ends.set(p, path[Math.max(0, path.length - 4)]);
    paths.push(simplify(path, Math.min(.12, mm / 2)));
  }
  for (const p of junctions) for (const next of graph.get(p)!) walk(p, next);
  for (const [p, edges] of graph) for (const next of edges) walk(p, next);
  if (maxGap > 0) for (const [p, inner] of ends) {
    const tip = point(p);
    let best: number | undefined, nearest = maxGap * mm;
    for (let dy = -Math.floor(maxGap); dy <= maxGap; dy++) for (let dx = -Math.floor(maxGap); dx <= maxGap; dx++) {
      if ((!dx && !dy) || p % stride + dx < 1 || p % stride + dx > width) continue;
      const q = p + dy * stride + dx, other = ends.get(q);
      if (!other) continue;
      const target = point(q);
      const vx = target[0] - tip[0], vy = target[1] - tip[1], distance = Math.hypot(vx, vy);
      if (distance > nearest) continue;
      const toward = (a: Point, b: Point, sign: number) => {
        const x = a[0] - b[0], y = a[1] - b[1];
        return sign * (x * vx + y * vy) >= .9 * Math.hypot(x, y) * distance;
      };
      if (toward(tip, inner, 1) && toward(target, other, -1)) { best = q; nearest = distance; }
    }
    if (best !== undefined) {
      paths.push([tip, point(best)]);
      ends.delete(p);
      ends.delete(best);
    }
  }
  return paths;
}

export function traceBitmap(raster: Raster, cutoff: number, mode: TraceMode = 'outline', options: TraceOptions = {}): Paths {
  if (mode === 'dither') return ditheredPaths(raster, options);
  if (options.faint && options.faint > cutoff) {
    raster = recoverFaint(raster, cutoff, options.faint);
    cutoff = 128;
  }
  if (mode === 'centerline') {
    const paths = centerlines(raster, cutoff, Math.max(0, Math.min(100, options.cleanup ?? 0)));
    if (!paths.length) throw new Error('No centerline strokes found. Try raising the trace threshold.');
    return paths;
  }
  const paths = rasterPaths(raster, 'outline', cutoff).map(path => simplify(path, .12)).filter(path => path.length >= 4);
  if (!paths.length) throw new Error('No outlines found. Try raising the trace threshold.');
  if (paths.reduce((sum, path) => sum + path.length, 0) > 100_000) throw new Error('Too many outline points. Try an image with less detail.');
  return paths;
}


export function fillClosedLoops(outlines: Paths, penWidth: number, zigZag = false): Paths {
  if (!validPenWidth(penWidth)) {
    throw new Error(`Pen tip width must be between ${minPenWidth} and ${maxPenWidth} mm.`);
  }
  const loops = outlines.filter(path => path.length >= 4 && path[0][0] === path[path.length - 1][0] && path[0][1] === path[path.length - 1][1]);
  if (!loops.length) return [];
  const extent = bounds(loops);
  if (Math.max(...Object.values(extent).map(Math.abs)) > 1_000_000) throw new Error('Artwork exceeds the supported coordinate range.');
  const grid = 10_000;
  // Resolve holes and normalize contour orientation before the negative offset.
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(loops.map(loop => loop.slice(0, -1).map(([x, y]) => ({ X: Math.round(x * grid), Y: Math.round(y * grid) }))), ClipperLib.PolyType.ptSubject, true);
  const polygons: ClipperLib.Paths = [];
  clipper.Execute(ClipperLib.ClipType.ctUnion, polygons, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
  const offset = new ClipperLib.ClipperOffset(2, .01 * grid);
  offset.AddPaths(polygons, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const inset = new ClipperLib.PolyTree();
  offset.Execute(inset, -Math.round(penWidth * grid / 2));

  const strokes: Point[][] = [];
  let strokeCount = 0;
  for (const { outer, holes } of ClipperLib.JS.PolyTreeToExPolygons(inset)) {
    const loops = [outer, ...holes].map(loop => loop.map(({ X, Y }): Point => [X / grid, Y / grid]));
    const { bottom, top } = bounds(loops);
    // Center the hatch separately for each inset island, so even a short island gets a row.
    const count = Math.ceil((top - bottom) / penWidth);
    const firstY = bottom + ((top - bottom) - (count - 1) * penWidth) / 2;
    const edges: { start: number; end: number; x: number; y: number; slope: number }[] = [];
    for (const loop of loops) for (let i = 0; i < loop.length; i++) {
      const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
      if (ay === by) continue;
      // Half-open edges count a shared vertex just once when sweeping across a loop.
      const start = Math.max(0, Math.ceil((Math.min(ay, by) - firstY) / penWidth));
      const end = Math.min(count, Math.ceil((Math.max(ay, by) - firstY) / penWidth));
      if (end > start) edges.push({ start, end, x: ax, y: ay, slope: (bx - ax) / (by - ay) });
    }
    // Sweep only active edges so memory depends on one row, not every intersection in the image.
    edges.sort((a, b) => a.start - b.start);
    let next = 0, active: typeof edges = [];
    let previousRow = -2;
    for (let row = 0; active.length || next < edges.length; row++) {
      active = active.filter(edge => edge.end > row);
      if (!active.length && next < edges.length) row = Math.max(row, edges[next].start);
      while (next < edges.length && edges[next].start === row) active.push(edges[next++]);
      const y = firstY + row * penWidth;
      const xs = active.map(edge => edge.x + edge.slope * (y - edge.y)).sort((a, b) => a - b);
      const reverse = row % 2 !== 0;
      for (let i = reverse ? xs.length - 2 : 0; i >= 0 && i + 1 < xs.length; i += reverse ? -2 : 2) {
        if (xs[i + 1] - xs[i] < .001) continue;
        // Keep connectors just inside the inset boundary, where polygon clipping includes them.
        const margin = zigZag ? Math.min(.001, (xs[i + 1] - xs[i]) / 4) : 0;
        const stroke: Point[] = reverse ? [[xs[i + 1] - margin, y], [xs[i] + margin, y]] : [[xs[i] + margin, y], [xs[i + 1] - margin, y]];
        let connected = false;
        if (zigZag && previousRow === row - 1) {
          const previous = strokes[strokes.length - 1];
          const from = previous[previous.length - 1], to = stroke[0];
          const segment = [from, to].map(([x, y]) => ({ X: Math.round(x * grid), Y: Math.round(y * grid) }));
          const clip = new ClipperLib.Clipper();
          clip.AddPath(segment, ClipperLib.PolyType.ptSubject, false);
          clip.AddPaths([outer, ...holes], ClipperLib.PolyType.ptClip, true);
          const result = new ClipperLib.PolyTree();
          clip.Execute(ClipperLib.ClipType.ctIntersection, result, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
          const length = (path: ClipperLib.Path) => path.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.X - path[index].X, point.Y - path[index].Y), 0);
          const inside = ClipperLib.Clipper.OpenPathsFromPolyTree(result).reduce((sum, path) => sum + length(path), 0);
          if (inside >= length(segment) - 2) {
            previous.push(...stroke);
            connected = true;
          }
        }
        if (!connected) strokes.push(stroke);
        previousRow = row;
        if (++strokeCount > 250_000) throw new Error('This fill would generate more than 250,000 strokes. Split the artwork into smaller jobs.');
      }
    }
  }
  return strokes;
}

export function pathsToSvg(paths: Paths, strokeWidth = .2): string {
  const { left, right, bottom, top } = bounds(paths);
  const fmt = (n: number) => Number(n.toFixed(3));
  const padding = strokeWidth / 2;
  const w = Math.max(.001, fmt(right - left + strokeWidth)), h = Math.max(.001, fmt(top - bottom + strokeWidth));
  const data = paths.map(path => path.map(([x, y], i) => `${i ? 'L' : 'M'}${fmt(x - left + padding)} ${fmt(top - y + padding)}`).join(' ')).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">\n  <path d="${data}" fill="none" stroke="black" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"/>\n</svg>\n`;
}
