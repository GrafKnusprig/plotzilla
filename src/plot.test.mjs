import test from 'node:test';
import assert from 'node:assert/strict';
import { bounds, clipPaths, dragRotation, drawShape, nextIncrement, preparePlot, reachableArea, resizeCrop, transform } from './plot.ts';

import { smoothPaths } from './smooth.ts';

const settings = { width: 10, height: 10, x: 1, y: 2, offsetX: 0.5, offsetY: -1, up: 4, down: 1, drawFeed: 600, travelFeed: 1200, zFeed: 300 };
const source = [[[0, 0], [1.12345, 2]], [[3, 3], [4, 4]]];

test('travel optimization reorders and reverses strokes without changing their geometry', () => {
  const bed = { ...settings, width: 100, x: 0, y: 0, offsetX: 0, offsetY: 0 };
  const first = [[0, 0], [1, 0]], far = [[90, 0], [91, 0]], near = [[5, 0], [2, 0]];
  const paths = [first, far, near];
  const run = (optimize, start) => preparePlot(paths, bed, start, false, undefined, false, false, 100, 100, true, 'Marlin', false, false, optimize);
  assert.deepEqual(run(false).paths, paths);
  assert.deepEqual(run(true).paths, [first, [[2, 0], [5, 0]], far]);
  assert.ok(run(true).seconds < run(false).seconds);
  assert.match(run(true).gcode, /G0 X2 Y0 F1200\nG1 Z1 F300\nG1 X5 Y0 F600/);
  assert.deepEqual(run(true, [92, 0]).paths[0], [[91, 0], [90, 0]]);
});

test('SVG smoothing reduces jitter without rounding persistent sharp corners', () => {
  const noisy = [[0, 0], [1, .2], [2, -.2], [3, .2], [4, -.2], [5, 0]];
  const square = [[0, 0], [0, 5], [5, 5], [5, 0], [0, 0]];
  const original = [noisy, square];
  assert.equal(smoothPaths(original, 0), original);
  const [clean, corners] = smoothPaths(original, 100);
  assert.deepEqual(clean[0], noisy[0]);
  assert.deepEqual(clean.at(-1), noisy.at(-1));
  assert.ok(Math.max(...clean.map(([, y]) => Math.abs(y))) < .12);
  assert.deepEqual(corners, square);
});

test('lift while traveling combines only the lift between strokes', () => {
  const { gcode } = preparePlot(source, settings, undefined, false, { start: '', end: '' }, false, false, 100, 100, true, 'Marlin', true);
  assert.match(gcode, /G0 Z4 F300\nG0 X0.5 Y3 F1200\nG1 Z1 F300/);
  assert.match(gcode, /G1 X1.623 Y5 F600\nG1 X3.5 Y6 Z4 F[\d.]+\nG1 Z1 F300/);
  assert.match(gcode, /G1 X4.5 Y7 F600\nG0 Z4 F300\n$/);
});

test('lower while traveling works alone or shares the move with lift', () => {
  const run = lift => preparePlot(source, settings, undefined, false, { start: '', end: '' }, false, false, 100, 100, true, 'Marlin', lift, true).gcode;
  assert.match(run(false), /G1 X1.623 Y5 F600\nG0 Z4 F300\nG1 X3.5 Y6 Z1 F[\d.]+\nG1 X4.5 Y7 F600/);
  assert.match(run(true), /G1 X1.623 Y5 F600\nG1 X2.562 Y5.5 Z4 F[\d.]+\nG1 X3.5 Y6 Z1 F[\d.]+\nG1 X4.5 Y7 F600/);
});

test('crop trims segments without joining disconnected visible strokes', () => {
  const rect = { left: 0, right: 4, bottom: 0, top: 4 };
  const paths = [[[-1, 1], [1, 1], [5, 1], [5, 3], [3, 3], [3, 5]], [[-1, 4], [-1, 0]], [[0, 0], [4, 4]]];
  assert.deepEqual(clipPaths(paths, rect), [[[0, 1], [1, 1], [4, 1]], [[4, 3], [3, 3], [3, 4]], [[0, 0], [4, 4]]]);
});

test('crop handles can trim from a corner or symmetrically around the center', () => {
  const full = { left: 0, right: 10, bottom: 0, top: 8 };
  assert.deepEqual(resizeCrop(full, full, 2, [-2, -3], false), { ...full, right: 8, top: 5 });
  assert.deepEqual(resizeCrop(full, full, 2, [-2, -3], true), { left: 2, right: 8, bottom: 3, top: 5 });
  assert.deepEqual(resizeCrop({ ...full, right: 8 }, full, 2, [10, 10], false), full);
});

test('drawing tools snap lines to 45-degree increments and close squares', () => {
  assert.deepEqual(drawShape('Line', [2, 3], [7, 5], true), [[2, 3], [7, 3]]);
  assert.deepEqual(drawShape('Line', [2, 3], [3, 0], true), [[2, 3], [2, 0]]);
  assert.deepEqual(drawShape('Line', [2, 3], [7, 0], true), [[2, 3], [5, 0]]);
  assert.deepEqual(drawShape('Line', [5, 5], [2, 9], true), [[5, 5], [2, 8]]);
  assert.deepEqual(drawShape('Line', [2, 3], [7, 5], false), [[2, 3], [7, 5]]);
  assert.deepEqual(drawShape('Rectangle', [5, 5], [2, 7], true), [[5, 5], [3, 5], [3, 7], [5, 7], [5, 5]]);
  assert.deepEqual(drawShape('Rectangle', [2, 3], [7, 5], false), [[2, 3], [7, 3], [7, 5], [2, 5], [2, 3]]);
});

test('keyboard increments snap in the requested direction and advance from grid points', () => {
  assert.equal(nextIncrement(3.2, 1, 1), 4);
  assert.equal(nextIncrement(3.2, 1, -1), 3);
  assert.equal(nextIncrement(-10, 10, -1), -20);
  assert.equal(nextIncrement(9.9, 10, 1), 10);
  assert.equal(nextIncrement(Math.PI / 6, Math.PI / 12, 1), Math.PI / 4);
});

test('rotation snapping rounds the absolute angle to 15-degree increments', () => {
  const angle = 20 * Math.PI / 180;
  const start = [1, 0], end = [Math.cos(angle), Math.sin(angle)];
  assert.ok(Math.abs(dragRotation(angle, start, end, false) - 2 * angle) < 1e-12);
  assert.ok(Math.abs(dragRotation(angle, start, end, true) - Math.PI / 4) < 1e-12);
  assert.equal(dragRotation(0, start, [end[0], -end[1]], true), -Math.PI / 12);
});

test('plot estimate includes known travel, drawing, lifts, dynamic speeds and dwells', () => {
  const bed = { ...settings, x: 0, y: 0, offsetX: 0, offsetY: 0 };
  const paths = [[[0, 0], [3, 0]], [[3, 4], [7, 4]]];
  const start = [0, .5];
  const steady = preparePlot(paths, bed, start);
  // The 0.5 mm approach never reaches travel speed; the other moves reach their requested speeds.
  const expected = 2 * Math.sqrt(.5 / 500) + (.2 + 20 / 500) + (.7 + 2 * 10 / 500) + 4 * (.6 + 5 / 100);
  assert.ok(Math.abs(steady.seconds - expected) < 1e-12);
  const dynamic = preparePlot(paths, bed, start, false, undefined, true);
  assert.ok(dynamic.seconds > steady.seconds);
  const estimated = preparePlot(paths, bed, start, false, undefined, true, true, 250, 250, false);
  assert.equal(estimated.gcode, '');
  assert.ok(Math.abs(estimated.seconds - dynamic.seconds - .5) < 1e-12);
  const exported = preparePlot(paths, bed, start, false, undefined, true, true, 250, 250);
  assert.equal(estimated.seconds, exported.seconds);
});

test('G-code flavors use their own pause, dwell, and startup commands', () => {
  const exportFor = (flavor, snippets) => preparePlot(source, settings, [2, 1], true, snippets, true, true, 250, 250, true, flavor);
  const marlin = exportFor('Marlin');
  assert.match(marlin.gcode, /\nG28\n/);
  assert.match(marlin.gcode, /\nM0\n/);
  assert.match(marlin.gcode, /\nG4 P250\n/);
  const klipper = exportFor('Klipper');
  assert.match(klipper.gcode, /\nPAUSE\n/);
  assert.match(klipper.gcode, /\nG4 P250\n/);
  assert.doesNotMatch(klipper.gcode, /\nG21\n/);
  assert.match(exportFor('RepRapFirmware').gcode, /\nM25\n/);
  const grbl = exportFor('Grbl');
  assert.match(grbl.gcode, /\nG4 P0\.25\n/);
  assert.match(grbl.gcode, /\nG1 Z4 F300\n/);
  assert.doesNotMatch(grbl.gcode, /\nG28\n/);
  assert.equal(grbl.seconds, marlin.seconds);
  assert.match(exportFor('Grbl', { start: '(my start)', end: '(my end)' }).gcode, /\n\(my start\)[\s\S]*\n\(my end\)\n$/);
  assert.match(exportFor('LinuxCNC').gcode, /\nG4 P0\.25\n[\s\S]*\nM2\n$/);
});

test('plot estimate slows for sharp corners but not straight-line subdivisions', () => {
  const bed = { ...settings, x: 0, y: 0, offsetX: 0, offsetY: 0 };
  const straight = preparePlot([[[0, 0], [2, 0]]], bed).seconds;
  const subdivided = preparePlot([[[0, 0], [.05, 0], [1, 0], [2, 0]]], bed).seconds;
  const corner = preparePlot([[[0, 0], [1, 0], [1, 1]]], bed).seconds;
  assert.ok(Math.abs(straight - subdivided) < 1e-12);
  assert.ok(corner > straight);
});

test('preview and export share coordinates; the pen lifts between strokes', () => {
  const plot = preparePlot(source, settings);
  assert.deepEqual(plot.paths[0], [[0.5, 3], [1.623, 5]]);
  assert.match(plot.gcode, /G0 Z4 F300\nG0 X0.5 Y3 F1200\nG1 Z1 F300\nG1 X1.623 Y5 F600\nG0 Z4 F300\nG0 X3.5 Y6 F1200/);
  assert.ok(plot.gcode.endsWith('G0 Z4 F300\n'));
});

test('rejects invalid bounds, calibration and feed rates', () => {
  assert.throws(() => preparePlot(source, { ...settings, x: 10 }), /exceeds the reachable plot area/);
  assert.throws(() => preparePlot(source, { ...settings, up: 1.0001 }), /Pen-up Z/);
  assert.throws(() => preparePlot(source, { ...settings, drawFeed: NaN }), /Fill in/);
  assert.throws(() => preparePlot(source, { ...settings, zFeed: 0.0001 }), /Feed rates/);
});

test('scaled and rotated artwork contributes to the combined machine bounds', () => {
  const a = transform([[[0, 0], [1, 0]]], 2, 1, 2, Math.PI / 2);
  const b = transform([[[0, 0], [1, 0]]], 4, 4, 1, 0);
  const plot = preparePlot([...a, ...b], settings);
  assert.deepEqual(bounds(plot.paths), { left: 2.5, right: 5.5, bottom: 4, top: 7 });
});

test('moves with the pen lifted before pausing and rejects an invalid start', () => {
  assert.match(preparePlot(source, settings, [5, 6], true).gcode, /G0 Z4 F300\nG0 X4.5 Y7 F1200\nM0\nG0 X0.5 Y3 F1200\nG1 Z1 F300/);
  assert.doesNotMatch(preparePlot(source, settings, [5, 6]).gcode, /M0/);
  assert.throws(() => preparePlot(source, settings, [11, 6], true), /start point must be inside/);
  assert.throws(() => preparePlot(source, settings, undefined, true), /Choose a start point/);
});

test('corrects physical pen offset and clips pen reach to the bed', () => {
  const bed = { ...settings, width: 220, height: 220, x: 0, y: 0, offsetX: 15, offsetY: -80 };
  assert.deepEqual(reachableArea(bed), { left: 15, right: 220, bottom: 0, top: 140 });
  const plot = preparePlot([[[110, 110], [120, 110]]], bed, [110, 110]);
  assert.deepEqual(plot.paths[0], [[95, 190], [105, 190]]);
  assert.match(plot.gcode, /G0 X95 Y190/);
  assert.throws(() => preparePlot([[[110, 141], [120, 141]]], bed), /reachable plot area/);
});

test('lifts relatively before homing by default and wraps generated moves in custom code', () => {
  assert.match(preparePlot(source, settings).gcode, /G91\nG0 Z20 F300\nG90\nG28\nG21\nG90\nG0 Z4/);
  const custom = preparePlot(source, settings, undefined, false, { start: 'G28\nG91', end: 'M84' }).gcode;
  assert.match(custom, /G28\nG91\nG21\nG90\nG0 Z4/);
  assert.match(custom, /G0 Z4 F300\n; Custom end G-code\nM84\n$/);
});

test('dynamic pen ramps along the original stroke and optionally dwells after every stroke', () => {
  const bed = { ...settings, width: 30, height: 30, x: 0, y: 0, offsetX: 0, offsetY: 0 };
  const stroke = [[0, 0], [4, 0], [4, 10]];
  const paths = [stroke, [[2, 2], [2.5, 2]], stroke, stroke];
  const snippets = { start: '', end: '' };
  const dynamic = preparePlot(paths, bed, undefined, false, snippets, true, true);
  assert.deepEqual(dynamic.paths, paths);
  assert.match(dynamic.gcode, /G1 X4 Y0 F[\d.]+\nG1 X4 Y1 F[\d.]+/);
  assert.match(dynamic.gcode, /G1 X2.5 Y2 F240\nG4 P100\nG0 Z4/);
  assert.match(dynamic.gcode, /G1 X4 Y10 F[\d.]+\nG4 P100\nG0 Z4 F300\n$/);
  assert.equal(dynamic.gcode.match(/G4 P100\nG0 Z4/g).length, paths.length);
  const noDwell = preparePlot(paths, bed, undefined, false, snippets, true);
  assert.equal(noDwell.gcode, dynamic.gcode.replaceAll('G4 P100\n', ''));
  assert.equal(preparePlot(paths, bed, undefined, false, snippets, true, true, 250, 250).gcode, dynamic.gcode.replaceAll('G4 P100\n', 'G4 P250\n'));
  const ranged = () => preparePlot(paths, bed, undefined, false, snippets, true, true, 50, 150).gcode;
  const durations = [...ranged().matchAll(/G4 P(\d+)\nG0 Z4/g)].map(([, ms]) => Number(ms));
  assert.equal(durations.length, paths.length);
  assert.ok(durations.every(ms => ms >= 50 && ms <= 150));
  assert.ok(new Set(durations).size > 1);
  assert.equal(ranged(), ranged());
  assert.throws(() => preparePlot(paths, bed, undefined, false, snippets, true, true, 150, 50), /minimum no greater than maximum/);
  assert.throws(() => preparePlot(paths, bed, undefined, false, snippets, true, true, 1.5, 50), /whole numbers/);
  const steady = preparePlot(paths, bed, undefined, false, snippets);
  assert.match(steady.gcode, /G1 X4 Y0 F600\nG1 X4 Y10\nG0 Z4/);
  assert.doesNotMatch(steady.gcode, /G4 P100/);
});

test('dynamic feed eases up and down along a straight stroke without overshooting', () => {
  const bed = { ...settings, width: 30, x: 0, y: 0, offsetX: 0, offsetY: 0 };
  const plot = preparePlot([[[0, 0], [20, 0]]], bed, undefined, false, undefined, true);
  const moves = [...plot.gcode.matchAll(/^G1 X([\d.]+) Y0 F([\d.]+)$/gm)];
  const positions = moves.map(([, x]) => Number(x));
  const speeds = moves.map(([, , feed]) => Number(feed));
  assert.deepEqual(positions, [1, 2, 3, 4, 5, 6, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(speeds[6], bed.drawFeed);
  assert.ok(speeds.slice(0, 7).every((speed, i) => speed > (speeds[i - 1] ?? 0)));
  assert.deepEqual(speeds.slice(0, 6), speeds.slice(7).reverse());
});
