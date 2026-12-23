import type { Paths } from './plot.ts';
import { effectOptions, hatchPaths } from './raster.ts';
import { rasterizeStlDepth, type StlEdgeView } from './stlEdges.ts';
import { traceSilhouette } from './stlLineArt.ts';
import type { Mesh } from './stlMesh.ts';

export const defaultCrossHatch = { hatch: effectOptions({ spacing: 1 }), intensity: 100, background: false, silhouette: true };
export const maxHatchIntensity = 200;
export type CrossHatch = typeof defaultCrossHatch;

export function stlLighting({ depths, slopesX, slopesY, factor, scale }: ReturnType<typeof rasterizeStlDepth>, intensity: number) {
  const gray = new Float32Array(depths.length);
  for (let i = 0; i < gray.length; i++) {
    if (!Number.isFinite(depths[i])) continue;
    // Depth gradients of the visible face give its camera-facing normal, without relying on STL winding.
    const nx = -slopesX[i] * factor * scale, ny = slopesY[i] * factor * scale;
    const diffuse = Math.max(0, (-.3 * nx + .4 * ny + .866) / Math.hypot(nx, ny, 1));
    gray[i] = 255 * Math.min(1, .15 + .85 * diffuse * intensity / 100);
  }
  return gray;
}

export function projectStlCrossHatch(mesh: Mesh, view: StlEdgeView, options: CrossHatch, artworkScale = 1): Paths {
  const grid = rasterizeStlDepth(mesh, view, false, 'Cross hatch');
  const { depths, scale, gw, gh } = grid;
  const gray = stlLighting(grid, options.intensity);
  const pixelsPerMm = 10;
  const halfW = view.width / 2, halfH = view.height / 2;
  const hatch = { ...options.hatch, spacing: options.hatch.spacing / artworkScale, dash: options.hatch.dash / artworkScale, gap: options.hatch.gap / artworkScale };
  const paths = hatchPaths(halfW / pixelsPerMm, halfH / pixelsPerMm, .5 / (scale * pixelsPerMm), hatch, (x, y, threshold, first) => {
    const col = Math.max(0, Math.min(gw - 1, Math.floor((halfW + x * pixelsPerMm) * scale)));
    const row = Math.max(0, Math.min(gh - 1, Math.floor((halfH - y * pixelsPerMm) * scale)));
    const i = row * gw + col;
    return Number.isFinite(depths[i]) ? gray[i] < threshold : options.background && first;
  }).map(path => path.map(([x, y]): [number, number] => [halfW + x * pixelsPerMm, halfH - y * pixelsPerMm]));
  return options.silhouette ? [...paths, ...traceSilhouette(grid, view)] : paths;
}
