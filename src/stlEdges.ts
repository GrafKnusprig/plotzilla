import type { Mesh } from './stlMesh.ts';

export type StlEdgeView = { yaw: number; pitch: number; zoom: number; x: number; y: number; width: number; height: number };
export type StlEdgePath = [[number, number], [number, number]];


type Point = [number, number, number];
type Edge = { a: number; b: number; normal: Point; coplanar: boolean; count: number; opposite: number; secondOpposite: number; alignment: number };

export function rasterizeStlDepth(mesh: Mesh, view: StlEdgeView, forEdges = false, shader = forEdges ? 'Grease pencil' : '3D line art') {
  const { yaw, pitch, zoom, x, y, width, height } = view;
  if (![yaw, pitch, zoom, x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || zoom <= 0) throw new Error('Invalid STL edge view.');
  if (mesh.vertices.length % 9) throw new Error('Invalid STL triangles.');


  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const factor = Math.min(width, height) * 1.36 * zoom / 2;
  const points: Point[] = [], ids = new Map<string, number>(), edges = new Map<string, Edge>();
  const triangles: number[][] = [];
  const vertices = mesh.vertices;
  function vertex(i: number): number {
    const vx = vertices[i], vy = vertices[i + 1], vz = vertices[i + 2];
    if (![vx, vy, vz].every(Number.isFinite)) throw new Error('Invalid STL coordinates.');
    const key = `${vx},${vy},${vz}`;
    const existing = ids.get(key);
    if (existing !== undefined) return existing;
    const horizontal = vx * cy - vy * sy, depth = vx * sy + vy * cy;
    const id = points.length;
    points.push([width * (1 + x) / 2 + horizontal * factor, height * (1 - y) / 2 - (vz * cp - depth * sp) * factor, vz * sp + depth * cp]);
    ids.set(key, id);
    return id;
  }
  for (let i = 0; i < vertices.length; i += 9) {
    const a = vertex(i), b = vertex(i + 3), c = vertex(i + 6);
    if (!forEdges) { triangles.push([a, b, c]); continue; }
    const ux = vertices[i + 3] - vertices[i], uy = vertices[i + 4] - vertices[i + 1], uz = vertices[i + 5] - vertices[i + 2];
    const vx = vertices[i + 6] - vertices[i], vy = vertices[i + 7] - vertices[i + 1], vz = vertices[i + 8] - vertices[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (!length) continue;
    const normal: Point = [nx / length, ny / length, nz / length];
    triangles.push([a, b, c]);
    for (const [p, q, opposite] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const key = p < q ? `${p},${q}` : `${q},${p}`;
      const edge = edges.get(key);
      if (!edge) edges.set(key, { a: p, b: q, normal, coplanar: true, count: 1, opposite, secondOpposite: opposite, alignment: 1 });
      else {
        const alignment = edge.normal[0] * normal[0] + edge.normal[1] * normal[1] + edge.normal[2] * normal[2];
        if (++edge.count === 2) {
          edge.secondOpposite = opposite;
          edge.alignment = p === edge.a ? -alignment : alignment;
        }
        if (Math.abs(alignment) < .99999) edge.coplanar = false;
      }
    }
  }

  // shortcut: a fixed depth grid approximates subpixel occlusion; upgrade to exact hidden-line clipping if needed.
  const scale = 512 / Math.max(width, height), gw = Math.max(1, Math.ceil(width * scale)), gh = Math.max(1, Math.ceil(height * scale));
  const depths = new Float64Array(gw * gh), slopesX = new Float64Array(gw * gh), slopesY = new Float64Array(gw * gh); depths.fill(-Infinity);
  let rasterWork = 0;
  for (const [ia, ib, ic] of triangles) {
    const a = points[ia], b = points[ib], c = points[ic];
    const ax = a[0] * scale, ay = a[1] * scale, bx = b[0] * scale, by = b[1] * scale, cx = c[0] * scale, cy = c[1] * scale;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-12) continue;
    const slopeX = ((b[2] - a[2]) * (cy - ay) - (c[2] - a[2]) * (by - ay)) / area;
    const slopeY = ((bx - ax) * (c[2] - a[2]) - (cx - ax) * (b[2] - a[2])) / area;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(gw - 1, Math.floor(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(gh - 1, Math.floor(Math.max(ay, by, cy)));
    // shortcut: bound overlapping-triangle rasterization, upgrade to accelerated hidden-line removal for larger workloads.
    rasterWork += Math.max(0, maxX - minX + 1) * Math.max(0, maxY - minY + 1);
    if (rasterWork > 30_000_000) throw new Error(`Model is too complex for ${shader} at this view.`);
    for (let py = minY; py <= maxY; py++) for (let px = minX; px <= maxX; px++) {
      const dx = px + .5 - ax, dy = py + .5 - ay;
      const u = (dx * (cy - ay) - dy * (cx - ax)) / area, v = ((bx - ax) * dy - (by - ay) * dx) / area;
      if (u >= 0 && v >= 0 && u + v <= 1) {
        const depth = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
        const index = py * gw + px;
        if (depth > depths[index]) { depths[index] = depth; slopesX[index] = slopeX; slopesY[index] = slopeY; }
      }
    }
  }

  return { factor, scale, gw, gh, depths, slopesX, slopesY, points, edges };
}

// Returns viewport-clipped pixel paths, with the origin at the top left.
export function projectStlEdges(mesh: Mesh, view: StlEdgeView, creaseAngle = 0): StlEdgePath[] {
  const { width, height } = view;
  const { scale, gw, gh, depths, slopesX, slopesY, points, edges } = rasterizeStlDepth(mesh, view, true);
  const creaseAlignment = Math.cos(Math.min(creaseAngle, Math.PI));
  const paths: StlEdgePath[] = [];
  for (const edge of edges.values()) {
    if (edge.count > 1 && edge.coplanar) continue;
    const a = points[edge.a], b = points[edge.b], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    if (creaseAngle > 0 && edge.count === 2 && edge.alignment > creaseAlignment) {
      const side = ([x, y]: Point) => dx * (y - a[1]) - dy * (x - a[0]);
      const first = side(points[edge.opposite]), second = side(points[edge.secondOpposite]);
      // Same-side faces form a silhouette regardless of winding; keep edge-on faces too.
      if ((first < 0 && second > 0) || (first > 0 && second < 0)) continue;
    }
    let start = 0, end = 1;
    for (const [p, q] of [[-dx, a[0]], [dx, width - a[0]], [-dy, a[1]], [dy, height - a[1]]]) {
      if (p === 0) { if (q < 0) end = -1; }
      else if (p < 0) start = Math.max(start, q / p);
      else end = Math.min(end, q / p);
    }
    if (start >= end || Math.hypot(dx, dy) < 1e-9) continue;
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) * (end - start) * scale * 2));
    const point = (t: number): [number, number] => [a[0] + dx * t, a[1] + dy * t];
    let run = -1;
    for (let i = 0; i < count; i++) {
      const t = start + (end - start) * (i + .5) / count;
      const px = Math.min(gw - 1, Math.max(0, Math.floor((a[0] + dx * t) * scale)));
      const py = Math.min(gh - 1, Math.max(0, Math.floor((a[1] + dy * t) * scale)));
      const index = py * gw + px;
      const surface = depths[index] + slopesX[index] * ((a[0] + dx * t) * scale - px - .5) + slopesY[index] * ((a[1] + dy * t) * scale - py - .5);
      const visible = a[2] + dz * t >= surface - .002;
      if (visible && run < 0) run = i;
      if (run >= 0 && (!visible || i === count - 1)) {
        const stop = visible && i === count - 1 ? i + 1 : i;
        paths.push([point(start + (end - start) * run / count), point(start + (end - start) * stop / count)]);
        run = -1;
      }
    }
  }
  return paths;
}
