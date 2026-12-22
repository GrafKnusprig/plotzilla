import test from 'node:test';
import assert from 'node:assert/strict';
import { projectStlEdges } from './stlEdges.ts';

const view = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0, width: 200, height: 100 };
const mesh = (...triangles) => ({ vertices: new Float32Array(triangles.flat(2)), normals: new Float32Array(0) });
const square = (z, size = .5) => [
  [[-size, 0, -size + z], [size, 0, -size + z], [size, 0, size + z]],
  [[-size, 0, -size + z], [size, 0, size + z], [-size, 0, size + z]],
];
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);

test('projects boundary edges and suppresses a coplanar triangulation diagonal', () => {
  const paths = projectStlEdges(mesh(...square(0)), view);
  assert.equal(paths.length, 4);
  const coords = paths.flat();
  close(Math.min(...coords.map(p => p[0])), 66);
  close(Math.max(...coords.map(p => p[0])), 134);
  close(Math.min(...coords.map(p => p[1])), 16);
  close(Math.max(...coords.map(p => p[1])), 84);
});

test('keeps a visible crease and ignores inconsistent face winding on a flat surface', () => {
  const flat = square(0);
  flat[1].reverse();
  assert.equal(projectStlEdges(mesh(...flat), view).length, 4);
  const folded = [flat[0], [[-.5, 0, -.5], [.5, 0, .5], [-.5, .2, .5]]];
  const paths = projectStlEdges(mesh(...folded), view);
  assert.ok(paths.some(([a, b]) => Math.abs(a[0] - b[0]) > 50 && Math.abs(a[1] - b[1]) > 50));
});

test('suppresses a shallow interior fold but keeps its silhouette with either winding', () => {
  const a = [0, 0, -.5], b = [0, 0, .5];
  const left = [a, b, [-.5, .02, 0]], right = [b, a, [.5, .02, 0]];
  const hasFold = paths => paths.some(([p, q]) => p[0] === 100 && q[0] === 100 && Math.abs(p[1] - q[1]) > 60);
  for (const face of [right, [...right].reverse()]) {
    const folded = mesh(left, face);
    assert.ok(hasFold(projectStlEdges(folded, view)));
    assert.ok(hasFold(projectStlEdges(folded, view, .04)));
    const smoothed = projectStlEdges(folded, view, .1);
    assert.equal(smoothed.length, 4);
    assert.ok(!hasFold(smoothed));
    assert.ok(hasFold(projectStlEdges(folded, { ...view, yaw: Math.PI / 2 }, .1)));
  }
  assert.ok(hasFold(projectStlEdges(mesh(left, right, [a, b, [.4, .01, 0]]), view, .1)));
});

test('matches viewer rotation, zoom and pan in viewport pixels', () => {
  const triangle = mesh([[0, 0, 0], [.2, 0, 0], [0, 0, .2]]);
  const paths = projectStlEdges(triangle, { ...view, yaw: Math.PI / 2, pitch: Math.PI / 2, zoom: 2, x: .2, y: -.2 });
  const points = paths.flat();
  assert.ok(points.some(([x, y]) => Math.abs(x - 120) < 1e-5 && Math.abs(y - 60) < 1e-5));
  assert.ok(points.some(([x, y]) => Math.abs(x - 120) < 1e-5 && Math.abs(y - 87.2) < 1e-5));
});

test('hides edges behind a closer surface and splits partially covered edges', () => {
  // Looking along +y, with x horizontal and z vertical.
  const back = [[-.5, 0, -.2], [.5, 0, -.2], [0, 0, .4]];
  const front = [
    [[-.1, .2, -.5], [.1, .2, -.5], [.1, .2, .5]],
    [[-.1, .2, -.5], [.1, .2, .5], [-.1, .2, .5]],
  ];
  const paths = projectStlEdges(mesh(back, ...front), view);
  const horizontal = paths.filter(([a, b]) => Math.abs(a[1] - b[1]) < 1e-5 && Math.abs(a[1] - 63.6) < 1e-4);
  assert.equal(horizontal.length, 2);
  assert.ok(horizontal[0][1][0] < 100 && horizontal[1][0][0] > 100);
});

test('rejects excessive overlapping triangle rasterization', () => {
  const face = [[-.5, 0, -.5], [.5, 0, -.5], [0, 0, .5]];
  assert.throws(() => projectStlEdges(mesh(...Array(1600).fill(face)), view), /too complex/);
});

test('clips to the viewport and validates view parameters', () => {
  const paths = projectStlEdges(mesh(...square(0)), { ...view, zoom: 2 });
  assert.ok(paths.length > 0);
  for (const path of paths) for (const [x, y] of path) assert.ok(x >= 0 && x <= 200 && y >= 0 && y <= 100);
  assert.throws(() => projectStlEdges(mesh(...square(0)), { ...view, zoom: 0 }), /Invalid STL edge view/);
});
