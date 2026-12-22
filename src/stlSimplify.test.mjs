import test from 'node:test';
import assert from 'node:assert/strict';
import { simplifyStlPaths } from './stlSimplify.ts';

const line = (x1, y1, x2, y2) => [[x1, y1], [x2, y2]];

test('zero tolerance returns the input unchanged', () => {
  const paths = [line(0, 0, 1, 0), line(1.05, 0, 2, 0)];
  assert.equal(simplifyStlPaths(paths, 0), paths);
});

test('joins shuffled and reversed segments and simplifies only within tolerance', () => {
  const paths = [line(0, 0, 1, .05), line(3, 0, 2, 0), line(2, 0, 1, .05), line(3, 0, 3, 2)];
  assert.deepEqual(simplifyStlPaths(paths, .1), [[[0, 0], [3, 0], [3, 2]]]);
  assert.deepEqual(simplifyStlPaths(paths, .01), [[[0, 0], [1, .05], [2, 0], [3, 0], [3, 2]]]);
});

test('deduplicates near-parallel junction arms without dropping a distinct arm', () => {
  const through = [[0, 0], [2, 0], [4, 0]];
  const arm = line(2, 0, 3.9, .05);
  const distinct = line(2, 0, 2, 2);
  assert.deepEqual(simplifyStlPaths([through, arm, distinct], .1), [through.slice(0, 2), through.slice(1), distinct]);
});

test('simplifies a closed stroke without collapsing a tiny closed form', () => {
  const square = [[0, 0], [1, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
  const small = [[4, 0], [4.1, 0], [4, .1], [4, 0]];
  const edges = square.slice(1).map((p, i) => [square[i], p]);
  assert.deepEqual(simplifyStlPaths([...edges, small], .25), [square.filter((_, i) => i !== 1), small]);
});

test('removes close near-parallel overlap but keeps crossings, extensions and separate strokes', () => {
  const main = line(0, 0, 40, 0);
  const overlap = line(23, .05, 20, .04);
  const crossing = line(10, -.04, 10, .04);
  const extending = line(38, .06, 42, .06);
  const separate = line(5, .15, 25, .15);
  const endToEnd = line(40.03, .04, 44, .04);
  assert.deepEqual(simplifyStlPaths([overlap, main, crossing, extending, separate, endToEnd], .1), [main, crossing, line(40, .06, 42, .06), separate, line(42, .04, 44, .04)]);
  assert.deepEqual(simplifyStlPaths([main, endToEnd], .1), [main, endToEnd]);
});

test('clips only the portions of a bowed stroke inside the overlap band', () => {
  const main = line(0, 0, 10, 0);
  const bowed = [[1, .08], [5, .16], [9, .08]];
  assert.deepEqual(simplifyStlPaths([main, bowed], .1), [main, line(2, .1, 8, .1)]);
});

test('removes a reversed, differently segmented portion of a bent stroke', () => {
  const main = [[0, 0], [6, 0], [12, 6], [18, 6]];
  const duplicate = [[16, 6], [12, 6], [9, 3], [6, 0], [4, 0]];
  assert.deepEqual(simplifyStlPaths([main, duplicate], .1), [main]);
});

test('combines multiple covering intervals and rejoins exact retained endpoints', () => {
  const paths = [line(0, 0, 6, 3), line(6, 3, 12, 6), line(9, 4.5, 3, 1.5), line(10, 5, 14, 7)];
  assert.deepEqual(simplifyStlPaths(paths, .1), [line(0, 0, 14, 7)]);
});

test('retains both uncovered tails around an interior overlap', () => {
  const main = line(0, 0, 10, 0);
  const diagonal = line(1, -.5, 9, .5);
  assert.deepEqual(simplifyStlPaths([main, diagonal], .125), [main, line(1, -.5, 4, -.125), line(6, .125, 9, .5)]);
});

test('caps the overlap radius and never uses discarded ink to cover another segment', () => {
  const main = line(0, 0, 10, 0);
  const close = line(0, .35, 10, .35);
  const separate = line(0, .7, 10, .7);
  assert.deepEqual(simplifyStlPaths([main, close, separate], 5), [main, separate]);
});

test('stitches a chain of tiny fragments, including a modest bend and reversed segments', () => {
  const paths = [line(0, 0, .02, 0), line(.08, .01, .06, 0), line(.12, .03, .14, .04)];
  assert.deepEqual(simplifyStlPaths(paths, .05), [line(0, 0, .14, .04)]);
  assert.deepEqual(simplifyStlPaths(paths, .03), paths);
});

test('caps the stitch distance and leaves junctions alone', () => {
  const main = line(0, 0, 1, 0);
  const distant = line(1.51, 0, 3, 0);
  assert.deepEqual(simplifyStlPaths([main, distant], 5), [main, distant]);
  const junction = [line(1.05, 0, 2, 0), line(1.05, 0, 1.05, 1), line(1.05, 0, 1.05, -1)];
  assert.deepEqual(simplifyStlPaths([main, ...junction], .1), [main, ...junction]);
});

test('does not choose between compatible continuations', () => {
  const paths = [line(0, 0, 1, 0), line(1.08, .02, 2, .4), line(1.08, -.02, 2, -.4)];
  assert.deepEqual(simplifyStlPaths(paths, .1), paths);
});

test('skips crowded stitch neighborhoods', () => {
  const paths = Array.from({ length: 1_000 }, (_, i) => line(i / 10_000, 0, (i + .5) / 10_000, 0));
  assert.deepEqual(simplifyStlPaths(paths, .5), paths);
});

test('handles large chains and many independent overlapping pairs', () => {
  const count = 10_000;
  const chain = Array.from({ length: count }, (_, i) => line(i, 0, i + 1, 0));
  assert.deepEqual(simplifyStlPaths(chain, .1), [line(0, 0, count, 0)]);
  const pairs = Array.from({ length: count }, (_, i) => [line(0, i, 2, i), line(.1, i + .05, 1.9, i + .05)]);
  assert.deepEqual(simplifyStlPaths(pairs.flat(), .1), pairs.map(([main]) => main));
  const dense = Array.from({ length: count }, (_, i) => line(.1, i / (20 * count), 1.9, i / (20 * count)));
  assert.deepEqual(simplifyStlPaths([line(0, 0, 2, 0), ...dense], .1), [line(0, 0, 2, 0)]);
});
