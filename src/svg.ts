import svgpath from 'svgpath';
import { bounds, type Paths, type Point } from './plot.ts';

const svgPointLimit = 500_000;

export function flattenSvgPath(data: string, transform: string, budget = svgPointLimit): Paths {
  const parsed = svgpath(data);
  if (parsed.err) throw new Error('Invalid SVG path data.');
  const paths: Point[][] = [];
  let path: Point[] = [];
  function add(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid SVG coordinates.');
    const last = path[path.length - 1];
    if (last?.[0] === x && last[1] === y) return;
    if (--budget < 0) throw new Error('SVG has too many plot points. Simplify the drawing and try again.');
    path.push([x, y]);
  }
  parsed.abs().unshort().unarc().transform(transform).iterate((segment, _i, x, y) => {
    switch (segment[0]) {
      case 'M':
        if (path.length > 1) paths.push(path);
        path = [];
        add(segment[1], segment[2]);
        break;
      case 'L': add(segment[1], segment[2]); break;
      case 'H': add(segment[1], y); break;
      case 'V': add(x, segment[1]); break;
      case 'Z': case 'z': if (path.length) add(...path[0]); break;
      case 'Q': case 'C': {
        const [, ax, ay, bx, by] = segment;
        // shortcut: fixed Bézier subdivisions until export scale controls the tolerance.
        for (let step = 1; step <= 24; step++) {
          const t = step / 24, u = 1 - t;
          if (segment[0] === 'Q') add(u * u * x + 2 * u * t * ax + t * t * bx, u * u * y + 2 * u * t * ay + t * t * by);
          else add(
            u ** 3 * x + 3 * u * u * t * ax + 3 * u * t * t * bx + t ** 3 * segment[5],
            u ** 3 * y + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * segment[6],
          );
        }
      }
    }
  });
  if (path.length > 1) paths.push(path);
  return paths;
}

function shapeData(element: Element): string {
  const n = (name: string) => Number((element.getAttribute(name) ?? '').trim().replace(/px$/, ''));
  switch (element.localName) {
    case 'path': return element.getAttribute('d') ?? '';
    case 'line': return `M${n('x1')},${n('y1')} L${n('x2')},${n('y2')}`;
    case 'polyline': case 'polygon': {
      const points = element.getAttribute('points')?.trim();
      return points ? `M${points}${element.localName === 'polygon' ? 'Z' : ''}` : '';
    }
    case 'rect': {
      const x = n('x'), y = n('y'), w = n('width'), h = n('height');
      if (!(w > 0 && h > 0)) return '';
      const rx = Math.min(w / 2, element.hasAttribute('rx') ? n('rx') : n('ry'));
      const ry = Math.min(h / 2, element.hasAttribute('ry') ? n('ry') : n('rx'));
      if (!(rx > 0 && ry > 0)) return `M${x},${y} h${w} v${h} h${-w} Z`;
      const arc = `a${rx},${ry} 0 0 1`;
      return `M${x + rx},${y} h${w - 2 * rx} ${arc} ${rx},${ry} v${h - 2 * ry} ${arc} ${-rx},${ry} h${2 * rx - w} ${arc} ${-rx},${-ry} v${2 * ry - h} ${arc} ${rx},${-ry} Z`;
    }
    case 'circle': case 'ellipse': {
      const x = n('cx'), y = n('cy');
      const rx = n(element.localName === 'circle' ? 'r' : 'rx');
      const ry = n(element.localName === 'circle' ? 'r' : 'ry');
      if (!(rx > 0 && ry > 0)) return '';
      return `M${x - rx},${y} a${rx},${ry} 0 1 0 ${2 * rx},0 a${rx},${ry} 0 1 0 ${-2 * rx},0 Z`;
    }
    default: return '';
  }
}

export async function importSvg(file: File): Promise<Paths> {
  if (file.size > 2 * 1024 * 1024) throw new Error('SVG exceeds the 2 MB import limit.');
  const source = await file.text();
  if (/<!DOCTYPE\b/i.test(source)) throw new Error('Remove the SVG document type declaration before importing.');
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.querySelector('parsererror') || doc.doctype) throw new Error('Expected a valid SVG without a document type declaration.');
  const paths: (readonly Point[])[] = [];
  let budget = svgPointLimit;
  // Read only geometric attributes from the detached XML; never mount or render it.
  const pending: { element: Element; parentTransform: string }[] = [{ element: root, parentTransform: '' }];
  while (pending.length) {
    const { element, parentTransform } = pending.pop()!;
    if (element.namespaceURI !== root.namespaceURI || element.getAttribute('display') === 'none' || element.getAttribute('visibility') === 'hidden' ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(element.getAttribute('style') ?? '')) continue;
    const localTransform = element.getAttribute('transform')?.trim();
    const transform = localTransform ? `${parentTransform} ${localTransform}` : parentTransform;
    if (transform.length > 16_384) throw new Error('SVG has too many nested transforms.');
    if (element === root || element.localName === 'g' || element.localName === 'a') {
      for (let i = element.children.length - 1; i >= 0; i--) pending.push({ element: element.children[i], parentTransform: transform });
    } else {
      const data = shapeData(element);
      if (!data) continue;
      for (const path of flattenSvgPath(data, transform, budget)) {
        paths.push(path);
        budget -= path.length;
      }
    }
  }
  const { left, right, bottom, top } = bounds(paths);
  const size = Math.max(right - left, top - bottom);
  if (!(size > 0 && Number.isFinite(size))) throw new Error('No supported SVG geometry. Convert text and referenced shapes to paths first.');
  return paths.map(path => path.map(([x, y]) => [((x - left) / size - (right - left) / size / 2) * 70, ((top - y) / size - (top - bottom) / size / 2) * 70]));
}
