import type { Paths, Point } from './plot.ts';

const cache = new WeakMap<Paths, { strength: number; paths: Paths }>();

export function smoothPaths(paths: Paths, strength: number): Paths {
  if (!(strength > 0)) return paths;
  const cached = cache.get(paths);
  if (cached?.strength === strength) return cached.paths;
  const radius = .15 + 2.85 * Math.min(100, strength) / 100;
  const result = paths.map(path => smoothPath(path, radius));
  cache.set(paths, { strength, paths: result });
  return result;
}

function smoothPath(path: readonly Point[], radius: number): readonly Point[] {
  if (path.length < 3) return path;
  const first = path[0], last = path[path.length - 1];
  const closed = first[0] === last[0] && first[1] === last[1];
  const points = closed ? path.slice(0, -1) : path;
  if (points.length < 3) return path;
  const n = points.length;
  const extended = closed ? [...points, ...points, ...points] : points;
  const arc = new Float64Array(extended.length);
  for (let i = 1; i < extended.length; i++) arc[i] = arc[i - 1] + Math.hypot(extended[i][0] - extended[i - 1][0], extended[i][1] - extended[i - 1][1]);
  const distance = closed ? arc[n] : arc[n - 1];
  if (!distance) return path;
  radius = Math.min(radius, distance / 4);
  const offset = closed ? n : 0;
  const sample = (at: number): Point => {
    let lo = 0, hi = arc.length - 1;
    if (at <= 0) return extended[0];
    if (at >= arc[hi]) return extended[hi];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arc[mid] < at) lo = mid;
      else hi = mid;
    }
    const t = (at - arc[lo]) / (arc[hi] - arc[lo]);
    return [extended[lo][0] + t * (extended[hi][0] - extended[lo][0]), extended[lo][1] + t * (extended[hi][1] - extended[lo][1])];
  };
  const corners: number[] = [];
  const turn = (a: Point, b: Point, c: Point) => {
    const x = b[0] - a[0], y = b[1] - a[1], u = c[0] - b[0], v = c[1] - b[1];
    return Math.atan2(x * v - y * u, x * u + y * v);
  };
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { corners.push(i); continue; }
    const j = i + offset, at = arc[j];
    const near = turn(extended[j - 1], points[i], extended[j + 1]);
    const far = turn(sample(at - radius), points[i], sample(at + radius));
    // Keep an abrupt turn only when it persists at a wider scale, not just between adjacent noisy samples.
    if (Math.abs(near) >= Math.PI / 3 && Math.abs(far) >= Math.PI / 3 && near * far > 0) corners.push(i);
  }
  const boundaries = closed ? [...corners.map(i => i - n), ...corners, ...corners.map(i => i + n)] : corners;
  let next = 0;
  const smoothed = points.map((point, i): Point => {
    while (next < boundaries.length && boundaries[next] < i) next++;
    if (boundaries[next] === i) return point;
    const at = arc[i + offset];
    const left = next > 0 ? arc[boundaries[next - 1] + offset] : -Infinity;
    const right = next < boundaries.length ? arc[boundaries[next] + offset] : Infinity;
    const span = Math.min(radius, at - left, right - at);
    if (!span) return point;
    const a = sample(at - span), b = sample(at + span);
    const c = sample(at - span / 2), d = sample(at + span / 2);
    return [(point[0] * 4 + a[0] + b[0] + 2 * (c[0] + d[0])) / 10, (point[1] * 4 + a[1] + b[1] + 2 * (c[1] + d[1])) / 10];
  });
  return closed ? [...smoothed, smoothed[0]] : smoothed;
}
