import test from 'node:test';
import assert from 'node:assert/strict';
import { effects, rasterPaths } from './raster.ts';
import { flattenSvgPath } from './svg.ts';
import { fillClosedLoops, pathsToSvg, traceBitmap } from './trace.ts';

const solid = (width, height, gray) => ({ width, height, gray: new Float32Array(width * height).fill(gray) });

test('bitmap trace simplifies and exports closed outer and inner outlines', () => {
  const image = solid(32, 32, 255);
  for (let y = 2; y < 30; y++) for (let x = 2; x < 30; x++) {
    if (x < 8 || x >= 24 || y < 8 || y >= 24) image.gray[y * 32 + x] = 100;
  }
  assert.throws(() => traceBitmap(image, 90), /No outlines/);
  const paths = traceBitmap(image, 150);
  assert.equal(paths.length, 2);
  assert.ok(paths.every(path => path.length < 20 && path.length >= 4));
  const xml = pathsToSvg(paths);
  assert.match(xml, /width="[\d.]+mm"/);
  const result = flattenSvgPath(xml.match(/ d="([^"]+)"/)[1], '');
  assert.equal(result.length, 2);
  for (const path of result) assert.deepEqual(path[0], path.at(-1));
});

test('vector fill is spaced in millimeters, skips holes, and ignores open paths', () => {
  const square = (lo, hi) => [[lo, lo], [hi, lo], [hi, hi], [lo, hi], [lo, lo]];
  const fill = fillClosedLoops([square(0, 10), square(3, 7), [[-10, -10], [-5, -5]]], 2);
  assert.deepEqual([...new Set(fill.map(path => path[0][1]))], [2, 4, 6, 8]);
  assert.deepEqual(fill.filter(path => path[0][1] === 6), [[[1, 6], [2, 6]], [[8, 6], [9, 6]]]);
  assert.deepEqual(fill.filter(path => path[0][1] === 8), [[[9, 8], [1, 8]]]);
  assert.match(pathsToSvg(fill, 2), /stroke-width="2"/);
  assert.throws(() => fillClosedLoops([square(0, 10)], 0), /Pen tip width/);
});

test('inset skips a pen-width neck and still fills both wide regions', () => {
  const outline = [[0, 0], [8, 0], [8, 3], [12, 3], [12, 0], [20, 0], [20, 8], [12, 8], [12, 5], [8, 5], [8, 8], [0, 8], [0, 0]];
  const fill = fillClosedLoops([outline], 2);
  assert.ok(fill.some(path => path.every(([x]) => x < 8)));
  assert.ok(fill.some(path => path.every(([x]) => x > 12)));
  assert.ok(fill.every(path => path.every(([x]) => x <= 8) || path.every(([x]) => x >= 12)));
  const narrow = [[0, 0], [8, 0], [8, 2], [0, 2], [0, 0]];
  assert.deepEqual(fillClosedLoops([narrow], 2), []);
  const thinIsland = [[0, 0], [8, 0], [8, 2.2], [0, 2.2], [0, 0]];
  assert.equal(fillClosedLoops([thinIsland], 2).length, 1);
});

test('dense fills can exceed the old scanline limit', () => {
  const outlines = [[[0, 0], [2, 0], [2, 610], [0, 610], [0, 0]]];
  const fill = fillClosedLoops(outlines, .1);
  assert.ok(fill.length > 5000);
  assert.ok(fill.every(path => path.every(([x, y]) => x >= .05 && x <= 1.95 && y >= .05 && y <= 609.95)));
});

test('all effects leave white paper blank', () => {
  for (const effect of effects) assert.deepEqual(rasterPaths(solid(4, 4, 255), effect), [], effect);
});

test('both dithers turn middle gray into half coverage without mutating the image', () => {
  const image = solid(4, 4, 128);
  for (const effect of ['Bayer dither', 'Floyd–Steinberg dither']) {
    const paths = rasterPaths(image, effect);
    const length = paths.reduce((sum, [[a], [b]]) => sum + b - a, 0);
    assert.equal(length, 8 * 70 / 4, effect);
  }
  assert.ok(image.gray.every(value => value === 128));
});

test('line art connects silhouette segments into a closed contour', () => {
  const [outline, ...rest] = rasterPaths(solid(2, 2, 0), 'Line art');
  assert.equal(rest.length, 0);
  assert.equal(outline.length, 9);
  assert.deepEqual(outline[0], outline.at(-1));
  assert.deepEqual(rasterPaths(solid(2, 2, 128), 'Line art', 100), []);
});

test('cross hatch adds the perpendicular layer only in shadows', () => {
  const options = { spacing: 25 };
  const mid = rasterPaths(solid(8, 8, 150), 'Cross hatch', 150, options);
  assert.equal(mid.length, 3);
  assert.ok(mid.every(([[, a], [, b]]) => a === b));
  const dark = rasterPaths(solid(8, 8, 80), 'Cross hatch', 150, options);
  assert.deepEqual(dark.slice(0, 3), mid);
  assert.equal(dark.length, 6);
  assert.ok(dark.slice(3).every(([[a], [b]]) => Math.abs(a - b) < 1e-9));
});

test('hatch angle, spacing, dash and gap change the plotted geometry', () => {
  const options = { spacing: 35, angle: 45, cross: 0, dash: 10, gap: 5 };
  const paths = rasterPaths(solid(8, 8, 0), 'Cross hatch', 150, options);
  assert.ok(paths.length > 3);
  for (const [[ax, ay], [bx, by]] of paths) {
    assert.ok(Math.abs((bx - ax) - (by - ay)) < 1e-9);
    assert.ok(Math.hypot(bx - ax, by - ay) <= 10 + 1e-9);
  }
  assert.ok(Math.abs(Math.hypot(paths[1][0][0] - paths[0][1][0], paths[1][0][1] - paths[0][1][1]) - 5) < 1e-9);
});

test('shorter dither marks reduce ink coverage', () => {
  const image = solid(4, 4, 128);
  const paths = rasterPaths(image, 'Bayer dither', 150, { mark: 50 });
  const length = paths.reduce((sum, [[a], [b]]) => sum + b - a, 0);
  assert.equal(length, 4 * 70 / 4);
});
