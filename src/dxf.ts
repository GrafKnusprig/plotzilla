import DxfParser, { type IArcEntity, type ICircleEntity, type IEllipseEntity, type ILineEntity, type ILwpolylineEntity, type IPolylineEntity } from 'dxf-parser';
import { bounds, transform, type Paths, type Point } from './plot.ts';

const tau = 2 * Math.PI;
const sweep = (start: number, end: number) => ((end - start) % tau + tau) % tau || tau;
export const dxfUnits = { Millimeters: 1, Centimeters: 10, Meters: 1000, Inches: 25.4, Feet: 304.8 } as const;
export type DxfUnit = keyof typeof dxfUnits;

export function parseDxf(source: string, units: DxfUnit = 'Millimeters'): Paths {
  if (source.startsWith('AutoCAD Binary DXF')) throw new Error('Binary DXF is not supported. Save as ASCII DXF.');
  const drawing = new DxfParser().parseSync(source);
  if (!drawing) throw new Error('Invalid DXF drawing.');
  const mm = dxfUnits[units];
  const paths: Point[][] = [];
  let count = 0;
  const xy = ({ x, y }: { x: number; y: number }): Point => [x * mm, y * mm];
  function add(path: Point[], point: Point) {
    if (!point.every(Number.isFinite)) throw new Error('Invalid DXF coordinates.');
    if (++count > 500_000) throw new Error('DXF exceeds 500,000 plot points.');
    path.push(point);
  }
  function curve(path: Point[], angle: number, radius: number, at: (t: number) => Point, skipFirst = false) {
    if (!(radius > 0) || !Number.isFinite(radius) || !Number.isFinite(angle)) throw new Error('Invalid DXF curve.');
    const step = Math.min(Math.PI / 12, 4 * Math.asin(Math.sqrt(Math.min(1, .05 / (2 * radius)))));
    const segments = Math.ceil(Math.abs(angle) / step);
    if (segments > 500_000 - count) throw new Error('DXF exceeds 500,000 plot points.');
    for (let i = skipFirst ? 1 : 0; i <= segments; i++) add(path, at(i / segments));
  }

  // shortcut: top-level XY model geometry only until block insertion and OCS transforms are supported.
  for (const entity of drawing.entities ?? []) {
    if (entity.inPaperSpace || entity.visible === false) continue;
    const path: Point[] = [];
    if (entity.type === 'LINE') {
      for (const vertex of (entity as ILineEntity).vertices) add(path, xy(vertex));
    } else if (entity.type === 'LWPOLYLINE' || entity.type === 'POLYLINE') {
      const poly = entity as ILwpolylineEntity | IPolylineEntity;
      if ('is3dPolyline' in poly && (poly.is3dPolyline || poly.is3dPolygonMesh || poly.isPolyfaceMesh)) continue;
      const vertices = poly.vertices;
      if (vertices.length < 2) continue;
      add(path, xy(vertices[0]));
      for (let i = 0; i < vertices.length - (poly.shape ? 0 : 1); i++) {
        const a = vertices[i], b = vertices[(i + 1) % vertices.length];
        const [x, y] = xy(a), [endX, endY] = xy(b), dx = endX - x, dy = endY - y;
        const bulge = a.bulge ?? 0;
        if (Math.abs(bulge) < 1e-9 || (!dx && !dy)) { add(path, [endX, endY]); continue; }
        const offset = (1 / bulge - bulge) / 4;
        const cx = x + dx / 2 - dy * offset, cy = y + dy / 2 + dx * offset;
        const start = Math.atan2(y - cy, x - cx), angle = 4 * Math.atan(bulge), radius = Math.hypot(x - cx, y - cy);
        curve(path, angle, radius, t => t === 1 ? [endX, endY] : [cx + radius * Math.cos(start + angle * t), cy + radius * Math.sin(start + angle * t)], true);
      }
    } else if (entity.type === 'CIRCLE' || entity.type === 'ARC' || entity.type === 'ELLIPSE') {
      const e = entity as IArcEntity | ICircleEntity | IEllipseEntity;
      const [x, y] = xy(e.center);
      const [u, v] = 'majorAxisEndPoint' in e ? xy(e.majorAxisEndPoint) : [e.radius * mm, 0];
      const ratio = 'axisRatio' in e ? e.axisRatio : 1;
      const start = e.type === 'CIRCLE' ? 0 : e.startAngle ?? 0;
      const angle = e.type === 'CIRCLE' ? tau : sweep(start, e.endAngle ?? tau);
      curve(path, angle, Math.hypot(u, v), t => {
        if (t === 1 && angle === tau) return path[0];
        const cos = Math.cos(start + angle * t), sin = Math.sin(start + angle * t) * ratio;
        return [x + u * cos - v * sin, y + v * cos + u * sin];
      });
    }
    if (path.length >= 2) paths.push(path);
  }
  const { left, right, bottom, top } = bounds(paths);
  if (!paths.length || !Number.isFinite(right - left) || !Number.isFinite(top - bottom)) throw new Error('No supported 2D DXF geometry. Explode blocks and convert splines or text to polylines.');
  return transform(paths, -left / 2 - right / 2, -bottom / 2 - top / 2, 1, 0);
}

export function decodeDxf(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder();
  const signature = 'AutoCAD Binary DXF\r\n\x1a\0';
  if (decoder.decode(bytes.subarray(0, signature.length)) !== signature) return decoder.decode(bytes);
  const view = new DataView(buffer);
  let pos = signature.length;
  const legacy = bytes[pos + 1] !== 0;
  const lines: (number | string | bigint)[] = [];
  const between = (code: number, min: number, max: number) => code >= min && code <= max;
  while (pos < bytes.length) {
    let code = legacy ? view.getUint8(pos++) : view.getUint16(pos, true);
    if (!legacy) pos += 2;
    else if (code === 255) { code = view.getUint16(pos, true); pos += 2; }
    let value: number | string | bigint;
    const inRange = (min: number, max: number) => between(code, min, max);
    if (inRange(310, 319) || code === 1004) {
      const length = view.getUint8(pos++);
      if (pos + length > bytes.length) throw new Error('Truncated binary DXF data.');
      value = Array.from(bytes.subarray(pos, pos + length), b => b.toString(16).padStart(2, '0')).join('');
      pos += length;
    } else if (inRange(10, 59) || inRange(110, 149) || inRange(210, 239) || inRange(460, 469) || inRange(1010, 1059)) {
      value = view.getFloat64(pos, true); pos += 8;
    } else if (inRange(160, 169)) {
      value = view.getBigInt64(pos, true); pos += 8;
    } else if (inRange(90, 99) || inRange(420, 429) || inRange(440, 459) || code === 1071) {
      value = view.getInt32(pos, true); pos += 4;
    } else if (inRange(60, 79) || inRange(170, 179) || inRange(270, 279) || inRange(370, 389) || inRange(400, 409) || inRange(1060, 1070)) {
      value = view.getInt16(pos, true); pos += 2;
    } else if (inRange(280, 299)) {
      value = view.getUint8(pos++);
    } else {
      const end = bytes.indexOf(0, pos);
      if (end < 0) throw new Error('Truncated binary DXF string.');
      value = decoder.decode(bytes.subarray(pos, end)).replace(/[\r\n]/g, ' ');
      pos = end + 1;
    }
    lines.push(code, value);
    if (code === 0 && value === 'EOF') return lines.join('\n');
  }
  throw new Error('Binary DXF is missing its end marker.');
}

export async function importDxf(file: File): Promise<Paths> {
  if (file.size > 10 * 1024 * 1024) throw new Error('DXF exceeds the 10 MB import limit.');
  return parseDxf(decodeDxf(await file.arrayBuffer()));
}
