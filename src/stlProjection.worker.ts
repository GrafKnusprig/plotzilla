import { parseStl, type Mesh } from './stlMesh.ts';
import { projectStlEdges } from './stlEdges.ts';
import { projectStlCrossHatch } from './stlCrossHatch.ts';
import { projectStlDither } from './stlDither.ts';
import { projectStlLineArt } from './stlLineArt.ts';
import { simplifyStlPaths } from './stlSimplify.ts';
import { reduceStlInk } from './stlInk.ts';

import type { StlProjectionJob } from './useStlProjection.ts';

const meshes = new Map<string, Mesh>();

self.onmessage = async (event: MessageEvent<{ job?: StlProjectionJob; active: string[] }>) => {
  const { job, active } = event.data;
  for (const id of meshes.keys()) if (!active.includes(id)) meshes.delete(id);
  if (!job) return;
  let parsed: Mesh | undefined;
  try {
    let mesh = meshes.get(job.id);
    if (!mesh) {
      if (job.file.size > 32 * 1024 * 1024) throw new Error('STL preview supports files up to 32 MB.');
      mesh = parseStl(await job.file.arrayBuffer());
      meshes.set(job.id, mesh);
      parsed = { vertices: mesh.vertices.slice(), normals: mesh.normals.slice() };
    }
    const view = { ...job.view, width: 600, height: 400 };
    const pixels = job.dither ? projectStlDither(mesh, view, job.dither, job.scale)
      : job.crossHatch ? projectStlCrossHatch(mesh, view, job.crossHatch, job.scale)
      : job.lineArt ? projectStlLineArt(mesh, view, job.lineArt, job.penWidth, job.scale)
      : projectStlEdges(mesh, view, job.tolerance * Math.PI / 15);
    const projected = pixels.map(path => path.map(([x, y]): [number, number] => [(x - 300) * .1, (200 - y) * .1]));
    const paths = job.lineArt || job.crossHatch || job.dither ? projected : reduceStlInk(simplifyStlPaths(projected, job.tolerance), job.penWidth);
    self.postMessage({ id: job.id, key: job.key, paths, mesh: parsed });
  } catch (reason) {
    self.postMessage({ id: job.id, key: job.key, mesh: parsed, error: reason instanceof Error ? reason.message : 'Could not project STL.' });
  }
};
