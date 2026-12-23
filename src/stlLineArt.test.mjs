import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLineArt, projectStlLineArt } from './stlLineArt.ts';

const view = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0, width: 600, height: 400 };
const empty = { vertices: new Float32Array() };
const triangle = { vertices: new Float32Array([-.4, 0, -.4, .4, .2, -.4, 0, .35, .4]) };

test('line art clips horizontal background strokes without changing the model shading', () => {
  const options = { ...defaultLineArt, distance: 2, background: true, silhouette: false };
  const flat = projectStlLineArt(empty, view, options, .3);
  assert.equal(flat.length, 20);
  assert.deepEqual(flat[0], [[0, 10], [600, 10]]);
  assert.deepEqual(flat[1], [[0, 30], [600, 30]]);
  const enlarged = projectStlLineArt(empty, view, options, .15, 2);
  assert.equal(enlarged.length, 40);
  assert.equal((enlarged[1][0][1] - enlarged[0][0][1]) * 2 / 10, options.distance);
  const wrapped = projectStlLineArt(triangle, view, options, .3);
  const model = projectStlLineArt(triangle, view, { ...options, background: false }, .3);
  assert.deepEqual(wrapped.slice(0, model.length), model);
  assert.ok(model.some(path => path.some(([, y]) => y !== path[0][1])));
  const background = wrapped.slice(model.length);
  assert.ok(background.every(path => path.length === 2 && path[0][1] === path[1][1]));
  const [[leftStart, leftEnd], [rightStart, rightEnd]] = background.filter(path => path[0][1] === 190);
  assert.deepEqual(leftStart, [0, 190]);
  assert.deepEqual(rightEnd, [600, 190]);
  // At y=190 the projected triangle spans x≈250.6–349.4 (within a depth-grid pixel).
  assert.ok(Math.abs(leftEnd[0] - 250.6) < 1.2);
  assert.ok(Math.abs(rightStart[0] - 349.4) < 1.2);
});

test('strong bending preserves the model relief without displacing nearby background', () => {
  const options = { ...defaultLineArt, distance: 1, strength: 200, background: true };
  const paths = projectStlLineArt(triangle, view, options, .3);
  // The triangle spans y = 91.2–308.8. Rows above it miss; a row below can bend into it.
  for (const y of [65, 75, 85]) {
    assert.deepEqual(paths.find(path => path[0][1] === y), [[0, y], [600, y]]);
  }
  assert.deepEqual(paths.find(path => path[0][1] === 325), [[0, 325], [600, 325]]);
});

test('weight adds neighboring passes and noise deterministically varies spacing and pass count', () => {
  const options = { ...defaultLineArt, distance: 2, weight: 2, background: true };
  const project = settings => projectStlLineArt(empty, view, settings, .3);
  const weighted = project(options);
  assert.equal(weighted.length, 60);
  assert.deepEqual(weighted.slice(0, 3).map(path => path[0][1]), [8.5, 10, 11.5]);
  const noisyOptions = { ...options, noise: 100 };
  const noisy = project(noisyOptions);
  assert.deepEqual(noisy, project(noisyOptions));
  const unweighted = project({ ...noisyOptions, weight: 0 });
  const gaps = unweighted.slice(1).map((path, i) => path[0][1] - unweighted[i][0][1]);
  assert.ok(Math.min(...gaps) < 5);
  assert.ok(Math.max(...gaps) > 40);
  assert.ok(unweighted.some(([point]) => noisy.some(path => path[0][1] === point[1])));
  assert.notEqual(noisy.length, unweighted.length * 3);
});

test('strength controls bending and the default keeps only model strokes', () => {
  const options = { ...defaultLineArt, distance: 2, silhouette: false };
  assert.deepEqual(projectStlLineArt(empty, view, options, .3), []);
  const flat = projectStlLineArt(triangle, view, { ...options, strength: 0 }, .3);
  assert.ok(flat.length > 0);
  assert.ok(flat.every(path => path.every(([x, y]) => x > 0 && x < 600 && y === path[0][1])));
  const bent = projectStlLineArt(triangle, view, options, .3);
  assert.ok(bent.some(path => path.some(([, y]) => y !== path[0][1])));
});

test('optional silhouette adds a closed outline without changing shading or background', () => {
  const options = { ...defaultLineArt, distance: 2, background: true };
  const original = projectStlLineArt(triangle, view, { ...options, silhouette: false }, .3);
  const outlined = projectStlLineArt(triangle, view, options, .3);
  assert.deepEqual(outlined.slice(0, original.length), original);
  const [outline] = outlined.slice(original.length);
  assert.equal(outlined.length, original.length + 1);
  assert.deepEqual(outline[0], outline.at(-1));
  assert.ok(outline.every(([x, y]) => x > 0 && x < 600 && y > 0 && y < 400));
});

test('silhouette stops at the frame without drawing its border', () => {
  const options = { ...defaultLineArt, background: false };
  const cropped = { ...view, y: -.6, zoom: 2 };
  const original = projectStlLineArt(triangle, cropped, { ...options, silhouette: false }, .3);
  const outlined = projectStlLineArt(triangle, cropped, options, .3);
  const [outline] = outlined.slice(original.length);
  assert.equal(outlined.length, original.length + 1);
  assert.equal(outline[0][1], 400);
  assert.equal(outline.at(-1)[1], 400);
  assert.notDeepEqual(outline[0], outline.at(-1));
});

test('lines whose levels start below the frame still cover a model touching the bottom', () => {
  const options = { ...defaultLineArt, distance: 1, strength: 200, background: false, silhouette: false };
  const paths = projectStlLineArt(triangle, { ...view, y: -.6, zoom: 2 }, options, .3);
  assert.ok(paths.some(path => path.some(([, y]) => y >= 390)));
});
