import { clipPaths, type Paths, type Point } from './plot.ts';
import type { Mesh } from './stlMesh.ts';
import { rasterizeStlDepth, type StlEdgeView } from './stlEdges.ts';
import { simplify } from './stlSimplify.ts';

export const lineArtControls = {
  distance: { label: 'Line distance', min: .2, max: 10, step: .05 },
  noise: { label: 'Noise', min: 0, max: 100, step: 1 },
  weight: { label: 'Weight', min: 0, max: 4, step: 1 },
  strength: { label: 'Strength', min: 0, max: 200, step: 1 },
};
export const defaultLineArt = { distance: .65, noise: 0, weight: 0, strength: 100, background: false, silhouette: true };
export type LineArt = typeof defaultLineArt;
export const lineArtKeys = Object.keys(lineArtControls) as (keyof typeof lineArtControls)[];

// Stable per row, independent of the camera and other rows' pass counts.
function random(index: number) {
  let value = Math.imul(index ^ (index >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return ((value ^ (value >>> 16)) >>> 0) / 2 ** 32;
}

export function traceSilhouette({ depths, gw, gh, scale }: ReturnType<typeof rasterizeStlDepth>, { width, height }: StlEdgeView) {
  const stride = gw + 1;
  const outgoing = new Map<number, number[]>(), incoming = new Set<number>();
  const add = (a: number, b: number) => {
    const edges = outgoing.get(a);
    if (edges) edges.push(b);
    else outgoing.set(a, [b]);
    incoming.add(b);
  };
  // Trace only model/background transitions, not the viewport border.
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x, a = y * stride + x;
    if (!Number.isFinite(depths[i])) continue;
    if (y > 0 && !Number.isFinite(depths[i - gw])) add(a, a + 1);
    if (x + 1 < gw && !Number.isFinite(depths[i + 1])) add(a + 1, a + stride + 1);
    if (y + 1 < gh && !Number.isFinite(depths[i + gw])) add(a + stride + 1, a + stride);
    if (x > 0 && !Number.isFinite(depths[i - 1])) add(a + stride, a);
  }
  const point = (i: number): Point => [Math.min(width, (i % stride) / scale), Math.min(height, Math.floor(i / stride) / scale)];
  const paths: Point[][] = [];
  const walk = (start: number) => {
    while (outgoing.has(start)) {
      const path = [point(start)];
      let current = start, direction = 0;
      while (true) {
        const edges = outgoing.get(current);
        if (!edges) break;
        // At a diagonal contact, turn around the same occupied cell.
        const right = direction === 1 ? stride : direction === stride ? -1 : direction === -1 ? -stride : 1;
        const [next] = edges.splice(Math.max(0, edges.indexOf(current + right)), 1);
        if (!edges.length) outgoing.delete(current);
        if (next === start) { path.push(path[0]); break; }
        path.push(point(next));
        direction = next - current;
        current = next;
      }
      paths.push(simplify(path, .5 ** 2));
    }
  };
  for (const start of outgoing.keys()) if (!incoming.has(start)) walk(start);
  for (const start of outgoing.keys()) walk(start);
  return paths;
}

// Distance is in plot mm, pen width is already scale-adjusted, and output is in viewport pixels.
export function projectStlLineArt(mesh: Mesh, view: StlEdgeView, options: LineArt, penWidth: number, artworkScale = 1): Paths {
  const grid = rasterizeStlDepth(mesh, view);
  const { depths, gw, gh, scale } = grid;
  const relief = new Float32Array(depths.length);
  const strength = gh * Math.min(.09 * view.zoom, .18) * options.strength / 100;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {

    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const sample = depths[Math.max(0, Math.min(gh - 1, y + dy)) * gw + Math.max(0, Math.min(gw - 1, x + dx))];
      if (Number.isFinite(sample)) sum += Math.max(0, sample + .88) * (2 - Math.abs(dx)) * (2 - Math.abs(dy));
    }
    relief[y * gw + x] = sum * strength / 16;
  }
  // Keep the inverse depth warp monotone without tapering the relief on the model.
  for (let y = 1; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    relief[i] = Math.max(relief[i], relief[i - gw] - .8);
  }
  for (let y = gh - 2; y >= 0; y--) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    relief[i] = Math.max(relief[i], relief[i + gw] - .8);
  }

  const paths: Point[][] = [], background: Point[][] = [];
  const pixelsPerMm = 10;
  const distance = options.distance * pixelsPerMm / artworkScale, noise = options.noise / 100;
  const gap = (row: number) => distance * (1 + noise * (.1 + 2.7 * random(row * 2 + 1) ** 2 - 1));
  const step = Number.isFinite(penWidth) ? penWidth * pixelsPerMm / 2 : 0;
  const last = view.height + Math.max(...relief.subarray((gh - 1) * gw)) / scale;

  // Invert the depth warp at the drawn position; levels beyond the frame can still cross its bottom.
  const contourY = (center: number, x: number) => {
    const level = center * scale - .5;
    const mapped = (row: number) => row + relief[row * gw + x];
    let lo = 0, hi = gh - 1;
    if (level <= mapped(lo)) return center - relief[x] / scale;
    if (level >= mapped(hi)) return center - relief[hi * gw + x] / scale;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (mapped(mid) <= level) lo = mid;
      else hi = mid;
    }
    if (relief[lo * gw + x] === 0 && relief[hi * gw + x] === 0) return center;
    return (lo + .5 + (level - mapped(lo)) / (mapped(hi) - mapped(lo))) / scale;
  };

  let samples = 0;
  for (let row = 0, center = gap(0) / 2; center <= last; center += gap(++row)) {
    const extra = step > 0 ? Math.round(options.weight * (1 + (random(row * 2 + 2) * 2 - 1) * noise)) : 0;
    samples += gw * (1 + extra);
    if (samples > 16_000_000) throw new Error('3D line art is too dense. Increase line distance or reduce artwork size.');
    const contour = Array.from({ length: gw }, (_, x) => contourY(center, x));
    for (let pass = 0; pass <= extra; pass++) {
      const offset = (pass - extra / 2) * step;
      let run: Point[] = [];
      for (let col = -1; col <= gw; col++) {
        const x = Math.max(0, Math.min(gw - 1, col)), y = contour[x] + offset;
        const py = Math.min(gh - 1, Math.floor(y * scale));
        const onModel = Number.isFinite(depths[py * gw + x]);
        if (onModel) {
          run.push([Math.max(0, Math.min(view.width, (col + .5) / scale)), y]);
        } else {
          if (run.length > 1) paths.push(run);
          run = [];
        }
      }
      if (run.length > 1) paths.push(run);

      // Test occlusion at the unwarped camera row, not where the model stroke bends.
      const y = center + offset;
      if (!options.background || y < 0 || y > view.height) continue;
      const py = Math.min(gh - 1, Math.floor(y * scale));
      let start = 0;
      for (let x = 0; x <= gw; x++) {
        if (x < gw && !Number.isFinite(depths[py * gw + x])) continue;
        if (start < x && start / scale < view.width) {
          background.push([[start / scale, y], [Math.min(view.width, x / scale), y]]);
        }
        start = x + 1;
      }
    }
  }
  return [...clipPaths(paths, { left: 0, right: view.width, bottom: 0, top: view.height }).map(path => simplify([...path], .04)), ...background, ...(options.silhouette ? traceSilhouette(grid, view) : [])];
}
