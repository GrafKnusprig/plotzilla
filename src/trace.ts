import ClipperLib from 'clipper-lib';
import { bounds, type Paths, type Point } from './plot.ts';
import { rasterPaths, type Raster } from './raster.ts';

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

export function traceBitmap(raster: Raster, cutoff: number): Paths {
  const paths = rasterPaths(raster, 'Line art', cutoff).map(path => simplify(path, .12)).filter(path => path.length >= 4);
  if (!paths.length) throw new Error('No outlines found. Try raising the trace threshold.');
  if (paths.reduce((sum, path) => sum + path.length, 0) > 100_000) throw new Error('Too many outline points. Try an image with less detail.');
  return paths;
}

export const defaultPenWidth = .5;

export function fillClosedLoops(outlines: Paths, penWidth: number): Paths {
  if (!Number.isFinite(penWidth) || penWidth < .1 || penWidth > 10) {
    throw new Error('Pen tip width must be between 0.1 and 10 mm.');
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
    for (let row = 0; active.length || next < edges.length; row++) {
      active = active.filter(edge => edge.end > row);
      if (!active.length && next < edges.length) row = Math.max(row, edges[next].start);
      while (next < edges.length && edges[next].start === row) active.push(edges[next++]);
      const y = firstY + row * penWidth;
      const xs = active.map(edge => edge.x + edge.slope * (y - edge.y)).sort((a, b) => a - b);
      const reverse = row % 2 !== 0;
      for (let i = reverse ? xs.length - 2 : 0; i >= 0 && i + 1 < xs.length; i += reverse ? -2 : 2) {
        if (xs[i + 1] - xs[i] < .001) continue;
        strokes.push(reverse ? [[xs[i + 1], y], [xs[i], y]] : [[xs[i], y], [xs[i + 1], y]]);
        if (strokes.length > 250_000) throw new Error('This fill would generate more than 250,000 strokes. Split the artwork into smaller jobs.');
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
