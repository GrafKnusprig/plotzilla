import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeDxf, parseDxf } from './dxf.ts';
import { bounds } from './plot.ts';

const dxf = (entities, unit = 4) => [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, unit, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', ...entities, 0, 'ENDSEC', 0, 'EOF'].join('\n');

test('DXF preserves physical scale and Y direction', () => {
  assert.deepEqual(parseDxf(dxf([0, 'LINE', 10, 0, 20, 0, 11, 2, 21, 1]), 'Inches'), [[[-25.4, -12.7], [25.4, 12.7]]]);
});

test('DXF connects bulged polyline segments and closes the contour', () => {
  const paths = parseDxf(dxf([0, 'LWPOLYLINE', 90, 2, 70, 1, 10, 0, 20, 0, 42, 1, 10, 20, 20, 0]));
  assert.deepEqual(paths[0][0], paths[0].at(-1));
  assert.ok(bounds(paths).top - bounds(paths).bottom > 9.9);
});

test('DXF decodes binary CAD group records and defaults to millimeters', () => {
  const parts = [Buffer.from('AutoCAD Binary DXF\r\n\x1a\0')];
  const text = dxf([0, 'LINE', 10, 0, 20, 0, 11, 2, 21, 1], 1).split('\n');
  for (let i = 0; i < text.length; i += 2) {
    const code = Number(text[i]);
    const tag = Buffer.alloc(2);
    tag.writeUInt16LE(code);
    parts.push(tag);
    if (code === 70) { const field = Buffer.alloc(2); field.writeInt16LE(Number(text[i + 1])); parts.push(field); }
    else if (code >= 10 && code <= 59) { const field = Buffer.alloc(8); field.writeDoubleLE(Number(text[i + 1])); parts.push(field); }
    else parts.push(Buffer.from(text[i + 1] + '\0'));
  }
  const binary = Uint8Array.from(Buffer.concat(parts));
  assert.deepEqual(parseDxf(decodeDxf(binary.buffer)), [[[-1, -.5], [1, .5]]]);
});

test('DXF rejects empty drawings', () => {
  assert.throws(() => parseDxf(dxf([])), /No supported/);
});
