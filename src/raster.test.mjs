import test from 'node:test';
import assert from 'node:assert/strict';
import { ditherAlgorithms, effectOptions, effects, rasterPaths, resetHatchAngles, resetHatchCutoffs } from './raster.ts';
import { flattenSvgPath } from './svg.ts';
import { fillClosedLoops, pathsToSvg, traceBitmap } from './trace.ts';

const solid = (width, height, gray) => ({ width, height, gray: new Float32Array(width * height).fill(gray) });

test('hatch brightness reset restores every cutoff without changing angles or layers', () => {
  const options = effectOptions({ hatchCutoff: 10, crossCutoff: 20, thirdCutoff: 30, fourthCutoff: 40, angle: 30, firstLayer: 0 });
  assert.deepEqual(resetHatchCutoffs(options), effectOptions({ angle: 30, firstLayer: 0 }));
  assert.equal(options.hatchCutoff, 10);
});

test('dither trace links dot centers only within the merge distance', () => {
  const image = solid(7, 1, 255);
  for (const x of [0, 2, 4]) image.gray[x] = 0;
  assert.throws(() => traceBitmap(image, 150, 'dither', { mergeDistance: 1 }), /No connected/);
  const paths = traceBitmap(image, 150, 'dither', { mergeDistance: 2 });
  assert.equal(paths.length, 1);
  assert.equal(paths[0].length, 3);
  assert.ok(paths[0].every((point, i, path) => !i || Math.abs(Math.abs(point[0] - path[i - 1][0]) - 20) < 1e-9));
  const black = solid(4, 4, 0);
  const count = density => traceBitmap(black, 150, 'dither', { density }).flat().length;
  assert.equal(count(100), 16);
  assert.equal(count(200), 64);
});

test('faint recovery follows connected ink but ignores isolated pale marks', () => {
  const image = solid(24, 12, 255);
  image.gray.fill(0, 5 * 24 + 2, 5 * 24 + 8);
  image.gray.fill(185, 5 * 24 + 8, 5 * 24 + 16);
  image.gray.fill(185, 9 * 24 + 2, 9 * 24 + 10);
  const [base] = traceBitmap(image, 120, 'centerline');
  const extended = traceBitmap(image, 120, 'centerline', { faint: 200 });
  assert.equal(extended.length, 1);
  assert.ok(extended[0].at(-1)[0] > base.at(-1)[0]);
});

test('centerline cleanup bridges a short aligned gap', () => {
  const image = solid(24, 12, 255);
  image.gray.fill(0, 5 * 24 + 2, 5 * 24 + 8);
  image.gray.fill(0, 5 * 24 + 10, 5 * 24 + 18);
  const baseline = traceBitmap(image, 150, 'centerline');
  assert.equal(baseline.length, 2);
  const cleaned = traceBitmap(image, 150, 'centerline', { cleanup: 100 });
  assert.deepEqual(cleaned[2], [baseline[0].at(-1), baseline[1][0]]);
});

test('centerline traces a thick bar once and preserves a ring as a closed path', () => {
  const bar = solid(32, 24, 255);
  for (let y = 9; y < 14; y++) for (let x = 3; x < 29; x++) bar.gray[y * 32 + x] = 0;
  const paths = traceBitmap(bar, 150, 'centerline');
  assert.equal(paths.length, 1);
  assert.equal(paths[0].length, 2);
  assert.equal(paths[0][0][1], paths[0][1][1]);
  const ring = solid(24, 24, 255);
  for (let y = 3; y < 21; y++) for (let x = 3; x < 21; x++) {
    if (x < 7 || x >= 17 || y < 7 || y >= 17) ring.gray[y * 24 + x] = 0;
  }
  const loops = traceBitmap(ring, 150, 'centerline');
  assert.equal(loops.length, 1);
  assert.deepEqual(loops[0][0], loops[0].at(-1));
});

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
  assert.throws(() => fillClosedLoops([square(0, 10)], .09), /Pen tip width/);
  assert.ok(fillClosedLoops([square(0, 120)], 40).length);
  assert.throws(() => fillClosedLoops([square(0, 120)], 40.1), /Pen tip width/);
});

test('zig zag connects adjacent fill rows without crossing holes or separate islands', () => {
  const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
  const simple = fillClosedLoops([square(0, 0, 10)], 2, true);
  assert.equal(simple.length, 1);
  assert.equal(simple[0].length, 8);
  const fill = fillClosedLoops([square(0, 0, 10), square(3, 3, 4), square(20, 0, 10)], 2, true);
  assert.ok(fill.some(path => path.length > 2));
  for (const path of fill) for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    assert.ok(!(Math.min(a[0], b[0]) < 7 && Math.max(a[0], b[0]) > 3 && Math.min(a[1], b[1]) < 7 && Math.max(a[1], b[1]) > 3));
    assert.ok(Math.max(a[0], b[0]) <= 10 || Math.min(a[0], b[0]) >= 20);
  }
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
  for (const effect of Object.keys(effects)) assert.deepEqual(rasterPaths(solid(4, 4, 255), effect), [], effect);
});

test('threshold fill uses machine line thickness or a spacing override at any scale', () => {
  const image = solid(2, 2, 0);
  image.gray[1] = image.gray[3] = 255;
  for (const [scale, override, distance] of [[1, 0, 2], [2, 0, 2], [2, 3, 3], [2, 20, 10]]) {
    const paths = rasterPaths(image, 'line-art', 128, { thresholdSpacing: override }, { lineThickness: 2, scale });
    assert.equal(paths.length, Math.ceil(70 * scale / distance));
    assert.ok(paths.every(([[a], [b]]) => a === -35 && Math.abs(b * scale) <= 1 + 1e-10));
    for (let i = 1; i < paths.length; i++) {
      assert.ok(Math.abs((paths[i - 1][0][1] - paths[i][0][1]) * scale - distance) < 1e-10);
    }
  }
});

test('threshold pixelation enlarges the pen-width sampling grid without widening scan spacing', () => {
  const image = solid(7, 7, 255);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) image.gray[y * 7 + x] = 0;
  const paths = rasterPaths(image, 'line-art', 128, { pixelate: 0 }, { lineThickness: 2 });
  const blocks = rasterPaths(image, 'line-art', 128, { pixelate: 30 }, { lineThickness: 2 });
  assert.equal(paths.length, 15);
  assert.equal(blocks.length, 16);
  assert.ok(Math.abs(paths[0][1][0] + 5) < 1e-10);
  assert.ok(Math.abs(blocks[0][1][0] + 3) < 1e-10);
  assert.ok(Math.abs(blocks[0][0][1] - blocks[1][0][1] - 2) < 1e-10);
});

test('both dithers mark half the cells at middle gray with 10% marks by default', () => {
  const image = solid(4, 4, 128);
  for (const algorithm of Object.keys(ditherAlgorithms)) {
    const paths = rasterPaths(image, 'dither', 150, undefined, { algorithm });
    const length = paths.reduce((sum, [[a], [b]]) => sum + b - a, 0);
    assert.ok(Math.abs(paths.length / (120 * 120) - .5) < .02, algorithm);
    assert.ok(Math.abs(length / (paths.length * 70 / 120) - .1) < 1e-10, algorithm);
  }
  assert.ok(image.gray.every(value => value === 128));
});

test('Floyd–Steinberg darkness changes midtone coverage but preserves black and white', () => {
  const algorithm = 'floyd-steinberg';
  const image = solid(32, 32, 128);
  const coverage = cutoff => rasterPaths(image, 'dither', cutoff, { mark: 100 }, { algorithm }).reduce((sum, [[a], [b]]) => sum + b - a, 0) / (120 * 70);
  assert.ok(coverage(75) < .35);
  assert.ok(coverage(225) > .65);
  for (const cutoff of [1, 150, 254]) {
    assert.deepEqual(rasterPaths(solid(4, 4, 255), 'dither', cutoff, undefined, { algorithm }), []);
    assert.equal(rasterPaths(solid(4, 4, 0), 'dither', cutoff, undefined, { algorithm }).length, 120 * 120);
  }
});

test('dither spacing and mark lengths are fixed in plot mm at any scale or resolution', () => {
  for (const algorithm of Object.keys(ditherAlgorithms)) {
    for (const [scale, resolution, density] of [[.63, 4, 50], [1, 120, 100], [1.73, 7, 200]]) {
      const image = solid(resolution, resolution, 0);
      const cell = 70 / (120 * density / 100);
      const paths = rasterPaths(image, 'dither', 150, { density, mark: 100 }, { scale, algorithm });
      assert.equal(paths.length, Math.ceil(70 * scale / cell - 1e-9), algorithm);
      assert.ok(paths.every(([[a], [b]]) => a === -35 && b === 35));
      assert.ok(Math.abs((paths[0][0][1] - paths[1][0][1]) * scale - cell) < 1e-10);
      const marks = rasterPaths(image, 'dither', 150, { density, mark: 50 }, { scale, algorithm });
      const [[a], [b]] = marks[1];
      assert.ok(Math.abs((b - a) * scale - cell / 2) < 1e-10);
      assert.ok(Math.abs((marks[2][0][0] - a) * scale - cell) < 1e-10);
    }
  }
});

test('line art adds a distinct second contour only when enabled', () => {
  const image = solid(2, 2, 0);
  const primary = rasterPaths(image, 'outline', 150);
  const second = rasterPaths(image, 'outline', 90);
  assert.notDeepEqual(primary, second);
  assert.deepEqual(rasterPaths(image, 'outline', 150, { secondCutoff: 90 }), primary);
  assert.deepEqual(rasterPaths(image, 'outline', 150, { secondContour: 1, secondCutoff: 90 }), [...primary, ...second]);
  assert.deepEqual(rasterPaths(image, 'outline', 150, { secondContour: 1, secondCutoff: 150 }), primary);
});

test('line art connects silhouette segments into a closed contour', () => {
  const [outline, ...rest] = rasterPaths(solid(2, 2, 0), 'outline');
  assert.equal(rest.length, 0);
  assert.equal(outline.length, 9);
  assert.deepEqual(outline[0], outline.at(-1));
  assert.deepEqual(rasterPaths(solid(2, 2, 128), 'outline', 100), []);
});

test('cross hatch adds the perpendicular layer only in shadows', () => {
  const options = { spacing: 10, thirdLayer: 0, fourthLayer: 0 };
  const mid = rasterPaths(solid(8, 8, 150), 'cross-hatch', 150, options);
  assert.equal(mid.length, 7);
  assert.ok(mid.every(([[, a], [, b]]) => a === b));
  const dark = rasterPaths(solid(8, 8, 80), 'cross-hatch', 150, options);
  assert.deepEqual(dark.slice(0, 7), mid);
  assert.equal(dark.length, 14);
  assert.ok(dark.slice(7).every(([[a], [b]]) => Math.abs(a - b) < 1e-9));
});

test('cross hatch reset spaces the enabled layers and repeat presses rotate the preset', () => {
  const two = resetHatchAngles(effectOptions({ angle: 17, cross: 0, thirdLayer: 0 }), false);
  assert.deepEqual([two.angle, two.fourthAngle], [0, 90]);
  const three = resetHatchAngles(effectOptions({ angle: 23, thirdLayer: 0, fourthLayer: 1, fourthCutoff: 42 }), false);
  assert.deepEqual([three.angle, three.crossAngle, three.fourthAngle, three.fourthCutoff], [0, 40, 80, 42]);
  const four = resetHatchAngles(effectOptions({ thirdLayer: 1, fourthLayer: 1, crossAngle: 20 }), false);
  assert.deepEqual([four.angle, four.crossAngle, four.thirdAngle, four.fourthAngle], [0, 90, 45, 135]);
  const withoutFirst = resetHatchAngles(effectOptions({ firstLayer: 0, thirdLayer: 1, fourthLayer: 1 }), false);
  assert.deepEqual([withoutFirst.firstLayer, withoutFirst.crossAngle, withoutFirst.thirdAngle, withoutFirst.fourthAngle], [0, 0, 40, 80]);
  const once = resetHatchAngles(three, true);
  assert.deepEqual(once, { ...three, angle: 15 });
  assert.deepEqual(resetHatchAngles(once, true), { ...three, angle: 30 });
  assert.equal(resetHatchAngles({ ...three, angle: 180 }, true).angle, -165);
});

test('cross hatch supports four directions with independent layer thresholds', () => {
  const directions = (gray, options) => [...new Set(rasterPaths(solid(8, 8, gray), 'cross-hatch', 150, options)
    .map(([[ax, ay], [bx, by]]) => Math.round(Math.atan2(by - ay, bx - ax) * 180 / Math.PI)))];
  const options = { spacing: 10 };
  assert.deepEqual(directions(0, options), [0, 90, 45, 135]);
  assert.deepEqual(directions(70, options), [0, 90, 45]);
  assert.deepEqual(directions(0, { ...options, thirdLayer: 0 }), [0, 90, 135]);
  assert.deepEqual(directions(0, { ...options, firstLayer: 0, cross: 0, thirdLayer: 0 }), [135]);
  assert.deepEqual(directions(0, { firstLayer: 0, cross: 0, thirdLayer: 0, fourthLayer: 0 }), [0]);
});

test('cross hatch line spacing can go down to 0.1 mm', () => {
  for (const scale of [.7, 1, 2]) {
    const paths = rasterPaths(solid(8, 8, 0), 'cross-hatch', 150, { spacing: .1, cross: 0, thirdLayer: 0, fourthLayer: 0 }, { scale });
    assert.ok(Math.abs((paths[1][0][1] - paths[0][0][1]) * scale - .1) < 1e-10);
  }
  assert.equal(effectOptions({ spacing: .05 }).spacing, .1);
  assert.equal(effectOptions({ spacing: 35 }).spacing, 10);
  assert.equal(effectOptions({ density: 500 }).density, 200);
});

test('hatch angle, spacing, dash and gap change the plotted geometry', () => {
  const options = { spacing: 10, angle: 45, cross: 0, thirdLayer: 0, fourthLayer: 0, dash: 10, gap: 5 };
  const paths = rasterPaths(solid(8, 8, 0), 'cross-hatch', 150, options);
  assert.ok(paths.length > 3);
  for (const [[ax, ay], [bx, by]] of paths) {
    assert.ok(Math.abs((bx - ax) - (by - ay)) < 1e-9);
    assert.ok(Math.hypot(bx - ax, by - ay) <= 10 + 1e-9);
  }
  assert.ok(Math.abs(Math.hypot(paths[1][0][0] - paths[0][1][0], paths[1][0][1] - paths[0][1][1]) - 5) < 1e-9);
});

test('shorter dither marks reduce ink coverage', () => {
  const image = solid(4, 4, 128);
  const paths = rasterPaths(image, 'dither', 150, { mark: 50 });
  const length = paths.reduce((sum, [[a], [b]]) => sum + b - a, 0);
  assert.ok(Math.abs(length - 120 * 70 / 4) < 1e-8);
});
