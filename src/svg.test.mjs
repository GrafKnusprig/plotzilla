import test from 'node:test';
import assert from 'node:assert/strict';
import { flattenSvgPath } from './svg.ts';

test('SVG transforms and closed subpaths preserve separate strokes', () => {
  assert.deepEqual(flattenSvgPath('M0 0 h2 v1 z m4 0 l1 1', 'translate(10 20) scale(2)'), [
    [[10, 20], [14, 20], [14, 22], [10, 20]],
    [[18, 20], [20, 22]],
  ]);
});

test('SVG Béziers and arcs are flattened with their endpoints retained', () => {
  const [curve] = flattenSvgPath('M0 0 Q5 10 10 0 T20 0 A5 5 0 0 1 30 0', '');
  assert.deepEqual(curve[12], [5, 5]);
  assert.deepEqual(curve[24], [10, 0]);
  assert.deepEqual(curve[48], [20, 0]);
  assert.deepEqual(curve.at(-1), [30, 0]);
  assert.ok(curve.some(([x, y]) => x > 20 && x < 30 && Math.abs(y) > 4));
});

test('SVG importer rejects malformed paths and limits flattening output', () => {
  assert.throws(() => flattenSvgPath('M0 0 Q', ''), /Invalid SVG/);
  assert.throws(() => flattenSvgPath('M0 0 Q5 10 10 0', '', 10), /too many plot points/);
});
