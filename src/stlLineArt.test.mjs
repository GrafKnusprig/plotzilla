import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLineArt, projectStlLineArt } from './stlLineArt.ts';

const view = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0, width: 600, height: 400 };
const empty = { vertices: new Float32Array() };
const triangle = { vertices: new Float32Array([-.4, 0, -.4, .4, .2, -.4, 0, .35, .4]) };

test('line art bends continuous strokes over the model and leaves the background straight', () => {
  const options = { ...defaultLineArt, distance: 2 };
  const flat = projectStlLineArt(empty, view, options, .3);
  assert.equal(flat.length, 20);
  assert.deepEqual(flat[0], [[0, 10], [600, 10]]);
  assert.deepEqual(flat[1], [[0, 30], [600, 30]]);
  const wrapped = projectStlLineArt(triangle, view, options, .3);
  assert.equal(wrapped.length, flat.length);
  for (const [i, path] of wrapped.entries()) {
    assert.deepEqual(path[0], flat[i][0]);
    assert.deepEqual(path.at(-1), flat[i][1]);
  }
  assert.ok(wrapped.some(path => path.some(([, y]) => y < path[0][1] - 5)));
});

test('strong bending preserves the model relief without displacing nearby background', () => {
  const options = { ...defaultLineArt, distance: 1, strength: 200 };
  const paths = projectStlLineArt(triangle, view, options, .3);
  // The triangle spans y = 91.2–308.8. Rows above it miss; a row below can bend into it.
  for (const y of [65, 75, 85]) {
    assert.deepEqual(paths.find(path => path[0][1] === y), [[0, y], [600, y]]);
  }
  const wrapped = paths.find(path => path[0][1] === 325);
  assert.deepEqual(wrapped.at(-1), [600, 325]);
  assert.ok(wrapped.some(([x, y]) => x > 200 && x < 400 && y < 300));
});

test('weight adds neighboring passes and noise deterministically varies spacing and pass count', () => {
  const options = { ...defaultLineArt, distance: 2, weight: 2 };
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

test('strength controls bending and disabling the background keeps only model strokes', () => {
  const options = { ...defaultLineArt, distance: 2, background: false };
  assert.deepEqual(projectStlLineArt(empty, view, options, .3), []);
  const flat = projectStlLineArt(triangle, view, { ...options, strength: 0 }, .3);
  assert.ok(flat.length > 0);
  assert.ok(flat.every(path => path.every(([x, y]) => x > 0 && x < 600 && y === path[0][1])));
  const bent = projectStlLineArt(triangle, view, options, .3);
  assert.ok(bent.some(path => path.some(([, y]) => y !== path[0][1])));
});

test('lines whose levels start below the frame still cover a model touching the bottom', () => {
  const options = { ...defaultLineArt, distance: 1, strength: 200, background: false };
  const paths = projectStlLineArt(triangle, { ...view, y: -.6, zoom: 2 }, options, .3);
  assert.ok(paths.some(path => path.some(([, y]) => y >= 390)));
});
