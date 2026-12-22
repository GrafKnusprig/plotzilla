import type { Paths, Point } from './plot.ts';

type Vertex = { point: Point; neighbors: Map<Vertex, Edge> };
type Edge = { used: boolean };

function distanceSquared(p: Point, a: Point, dx: number, dy: number, lengthSquared: number) {
  const x = p[0] - a[0], y = p[1] - a[1];
  const t = lengthSquared ? Math.max(0, Math.min(1, (x * dx + y * dy) / lengthSquared)) : 0;
  return (x - t * dx) ** 2 + (y - t * dy) ** 2;
}

export function simplify(points: Point[], toleranceSquared: number): Point[] {
  const last = points.length - 1;
  if (last < 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[last] = 1;
  const pending = [[0, last]];
  let budget = 16 * points.length;
  while (pending.length) {
    const [start, end] = pending.pop()!;
    if (end - start < 2) continue;
    // shortcut: retain unexamined spans if Douglas–Peucker would exceed its work budget.
    if (end - start - 1 > budget) {
      keep.fill(1, start + 1, end);
      continue;
    }
    budget -= end - start - 1;
    const a = points[start], b = points[end], dx = b[0] - a[0], dy = b[1] - a[1], lengthSquared = dx * dx + dy * dy;
    let farthest = -1, max = toleranceSquared;
    for (let i = start + 1; i < end; i++) {
      const distance = distanceSquared(points[i], a, dx, dy, lengthSquared);
      if (distance > max) { farthest = i; max = distance; }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      pending.push([start, farthest], [farthest, end]);
    }
  }
  const result = points.filter((_, i) => keep[i]);
  return points[0] === points[last] && result.length < 4 ? points : result;
}

type Segment = { a: Point; b: Point; length: number; ux: number; uy: number };

function segment(a: Point, b: Point): Segment {
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  return { a, b, length, ux: dx / length, uy: dy / length };
}

const fractionEpsilon = 1e-12;

function uncoveredSegments(paths: Paths, radius: number): Segment[][] {
  const segments = paths.flatMap(path => path.slice(1).map((b, i) => segment(path[i], b))).filter(s => s.length > 0);
  const retained: Segment[][] = [];
  const grids = new Map<number, Map<string, Segment[]>>();
  // Longer segments take precedence; only surviving ink can cover subsequent segments.
  for (const index of segments.map((_, i) => i).sort((a, b) => segments[b].length - segments[a].length)) {
    const s = segments[index], { a, b, length, ux, uy } = s;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
    type Cut = { t: number; point?: Point };
    const covered: [Cut, Cut][] = [];
    search: for (const [size, grid] of grids) {
      const col = Math.floor(x / size), row = Math.floor(y / size);
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
        for (const by of grid.get(`${col + i},${row + j}`) ?? []) {
          const cosine = ux * by.ux + uy * by.uy;
          if (Math.abs(cosine) < .985) continue;
          const px = a[0] - by.a[0], py = a[1] - by.a[1];
          const along = px * by.ux + py * by.uy, run = cosine * length;
          const start: Cut = { t: -along / run }, end: Cut = { t: (by.length - along) / run };
          if ((by.a[0] - a[0]) * dy === (by.a[1] - a[1]) * dx) start.point = by.a;
          if ((by.b[0] - a[0]) * dy === (by.b[1] - a[1]) * dx) end.point = by.b;
          let [lo, hi] = run > 0 ? [start, end] : [end, start];
          const offset = px * by.uy - py * by.ux, drift = dx * by.uy - dy * by.ux;
          if (drift === 0) {
            if (Math.abs(offset) > radius) continue;
          } else {
            const p = (-radius - offset) / drift, q = (radius - offset) / drift;
            if (Math.min(p, q) > lo.t) lo = { t: Math.min(p, q) };
            if (Math.max(p, q) < hi.t) hi = { t: Math.max(p, q) };
          }
          if (Math.min(1, hi.t) - Math.max(0, lo.t) <= fractionEpsilon) continue;
          covered.push([lo, hi]);
          if (lo.t <= fractionEpsilon && hi.t >= 1 - fractionEpsilon) break search;
        }
      }
    }

    const pieces: Segment[] = retained[index] = [];
    const at = ({ t, point }: Cut): Point => t <= fractionEpsilon ? a : t >= 1 - fractionEpsilon ? b : point ?? [a[0] + t * dx, a[1] + t * dy];
    let cursor: Cut = { t: 0 };
    for (const [lo, hi] of covered.sort(([p], [q]) => p.t - q.t)) {
      if (lo.t > cursor.t + fractionEpsilon) pieces.push(segment(at(cursor), at(lo)));
      if (hi.t > cursor.t) cursor = hi;
    }
    if (cursor.t < 1 - fractionEpsilon) pieces.push(cursor.t === 0 ? s : segment(at(cursor), b));

    // Keep fragments at their parent's scale so queries need only a fixed neighborhood per level.
    const size = 2 ** Math.ceil(Math.log2(Math.max(radius, length)));
    for (const piece of pieces) {
      let grid = grids.get(size);
      if (!grid) { grid = new Map(); grids.set(size, grid); }
      const key = `${Math.floor((piece.a[0] + piece.b[0]) / 2 / size)},${Math.floor((piece.a[1] + piece.b[1]) / 2 / size)}`;
      let bucket = grid.get(key);
      if (!bucket) { bucket = []; grid.set(key, bucket); }
      // shortcut: skip indexing overflow in crowded cells to bound work; some overlap may remain.
      if (bucket.length < 32) bucket.push(piece);
    }
  }
  return retained;
}

function stitchGaps(vertices: Iterable<Vertex>, radius: number) {
  const ends = [...vertices].filter(v => v.neighbors.size === 1).map(v => ({
    v, ...segment(v.neighbors.keys().next().value!.point, v.point),
    col: Math.floor(v.point[0] / radius), row: Math.floor(v.point[1] / radius),
  }));
  type End = typeof ends[number];
  const grid = new Map<string, End[]>();
  for (const end of ends) {
    const key = `${end.col},${end.row}`;
    let bucket = grid.get(key);
    if (!bucket) { bucket = []; grid.set(key, bucket); }
    if (bucket.length < 33) bucket.push(end);
  }
  const matches = new Map<End, End>();
  search: for (const a of ends) {
    let match: End | undefined;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const bucket = grid.get(`${a.col + i},${a.row + j}`);
      if (!bucket) continue;
      // shortcut: skip crowded neighborhoods rather than guess from a truncated candidate list.
      if (bucket.length > 32) continue search;
      for (const b of bucket) {
        if (a === b) continue;
        const dx = b.v.point[0] - a.v.point[0], dy = b.v.point[1] - a.v.point[1], gap = Math.hypot(dx, dy);
        if (!(gap > 0 && gap <= radius)) continue;
        // Both tangents must face the gap within 30°, and agree within 45° after reversal.
        if (dx * a.ux + dy * a.uy < gap * Math.cos(Math.PI / 6) ||
            -dx * b.ux - dy * b.uy < gap * Math.cos(Math.PI / 6) ||
            a.ux * b.ux + a.uy * b.uy > -Math.SQRT1_2) continue;
        if (match) continue search;
        match = b;
      }
    }
    if (match) matches.set(a, match);
  }
  for (const [a, b] of matches) {
    if (matches.get(b) !== a) continue;
    const edge = { used: false };
    a.v.neighbors.set(b.v, edge);
    b.v.neighbors.set(a.v, edge);
    matches.delete(b);
  }
}

export function simplifyStlPaths(paths: Paths, tolerance: number): Paths {
  if (!(tolerance > 0) || !Number.isFinite(tolerance)) return paths;
  const vertices = new Map<string, Vertex>();
  function vertex(point: Point): Vertex {
    const key = `${point[0]},${point[1]}`;
    let v = vertices.get(key);
    if (!v) { v = { point, neighbors: new Map() }; vertices.set(key, v); }
    return v;
  }
  // A large simplification setting shouldn't erase separate projected contours.
  for (const pieces of uncoveredSegments(paths, Math.min(tolerance, .4))) {
    for (const piece of pieces) {
      const a = vertex(piece.a), b = vertex(piece.b);
      if (a === b || a.neighbors.has(b)) continue;
      const edge = { used: false };
      a.neighbors.set(b, edge);
      b.neighbors.set(a, edge);
    }
  }

  // Exact connectivity is already known; only loose ends can gain a bridge.
  stitchGaps(vertices.values(), Math.min(tolerance, .5));
  const toleranceSquared = tolerance * tolerance;
  const strokes: Point[][] = [];
  function walk(start: Vertex, next: Vertex, edge: Edge) {
    if (edge.used) return;
    const points = [start.point];
    let end = start;
    while (!edge.used) {
      edge.used = true;
      points.push(next.point);
      const previous = end;
      end = next;
      if (end.neighbors.size !== 2) break;
      for (const [v, e] of end.neighbors) {
        if (v !== previous) { next = v; edge = e; break; }
      }
    }
    strokes.push(simplify(points, toleranceSquared));
  }
  // Start at junctions and loose ends first; any unused edges then belong to cycles.
  for (const v of vertices.values()) if (v.neighbors.size !== 2) for (const [next, edge] of v.neighbors) walk(v, next, edge);
  for (const v of vertices.values()) for (const [next, edge] of v.neighbors) walk(v, next, edge);

  return strokes;
}
