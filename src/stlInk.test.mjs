import test from 'node:test';
import assert from 'node:assert/strict';
import { reduceStlInk } from './stlInk.ts';

const line = (x1, y1, x2, y2) => [[x1, y1], [x2, y2]];

test('prioritizes the longer contour and accounts for pen width', () => {
  const fragment = line(7.31, .12, 2.03, .12);
  const contour = [[0, 0], [10, 0], [10, 4]];
  const paths = [fragment, contour];
  assert.deepEqual(reduceStlInk(paths, 1), [contour]);
  assert.equal(reduceStlInk(paths, .2), paths);
});

test('preserves crossings, separate lines, and exposed tips in input order', () => {
  const crossing = line(5, -.8, 5, .8);
  const separate = line(2, .65, 8, .65);
  const tip = line(9, 0, 10.6, 0);
  const contour = line(0, 0, 10, 0);
  const repeated = line(7, 0, 2, 0);
  assert.deepEqual(reduceStlInk([crossing, separate, tip, repeated, contour], 1), [crossing, separate, tip, contour]);
});

test('uses the combined ink from multiple retained contours', () => {
  const left = line(0, 0, 5, 0);
  const right = line(5, 0, 10, 0);
  const seam = line(4, 0, 6, 0);
  assert.deepEqual(reduceStlInk([left, seam, right], 1), [left, right]);
});

test('drops over 10,000 dense fragments without losing a distinct crossing', () => {
  const outline = [[0, 0], [200, 0], [200, 100], [0, 100], [0, 0]];
  const crossing = line(25, -2, 25, 2);
  const noise = Array.from({ length: 12_000 }, (_, i) => {
    const x = 1 + (i % 1900) / 10;
    const y = ((i % 7) - 3) / 40;
    return line(x + 2, y, x, y);
  });
  assert.deepEqual(reduceStlInk([...noise, crossing, outline], 1), [crossing, outline]);
});

test('fails open for invalid widths, excessive sampling, or excessive occupied area', () => {
  const paths = [line(0, 0, 1, 0), line(0, 0, 1, 0)];
  for (const width of [0, -1, NaN, Infinity, 1e-8]) assert.equal(reduceStlInk(paths, width), paths);
  const long = [...paths, line(0, 0, 200_000, 0)];
  assert.equal(reduceStlInk(long, 1), long);
  const wide = [...paths, line(0, 0, 10_000, 0)];
  assert.equal(reduceStlInk(wide, 1), wide);
});
