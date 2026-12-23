import type { Paths } from './plot.ts';
import { ditherPaths, effectLimits, type DitherAlgorithm } from './raster.ts';
import { stlLighting } from './stlCrossHatch.ts';
import { rasterizeStlDepth, type StlEdgeView } from './stlEdges.ts';
import { traceSilhouette } from './stlLineArt.ts';
import type { Mesh } from './stlMesh.ts';

export type StlDither = { algorithm: DitherAlgorithm; cutoff: number; density: number; mark: number; intensity: number; silhouette: boolean };
export const defaultStlDither: StlDither = {
  algorithm: 'bayer', cutoff: 150, density: effectLimits.density[0], mark: effectLimits.mark[0], intensity: 100, silhouette: true,
};

export function projectStlDither(mesh: Mesh, view: StlEdgeView, options: StlDither, artworkScale = 1): Paths {
  const grid = rasterizeStlDepth(mesh, view, false, 'Dither');
  const { depths, scale, gw, gh } = grid;
  const gray = stlLighting(grid, options.intensity);
  const paths = ditherPaths(view.width, view.height, artworkScale / 10, options.algorithm, options.cutoff, options, (x, y) => {
    const col = Math.min(gw - 1, Math.floor(x * scale));
    const row = Math.min(gh - 1, Math.floor(y * scale));
    const i = row * gw + col;
    return Number.isFinite(depths[i]) ? gray[i] : NaN;
  }, (x, y) => [x, y]);
  return options.silhouette ? [...paths, ...traceSilhouette(grid, view)] : paths;
}
