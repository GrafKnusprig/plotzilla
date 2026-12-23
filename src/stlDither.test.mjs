import test from 'node:test';
import assert from 'node:assert/strict';
import { ditherAlgorithms } from './raster.ts';
import { defaultStlDither, projectStlDither } from './stlDither.ts';

const view = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0, width: 600, height: 400 };
const face = [-.4, .25, -.4, .4, .25, -.4, 0, .25, .4];
const mesh = (...vertices) => ({ vertices: new Float32Array(vertices) });

for (const algorithm of Object.keys(ditherAlgorithms)) {
  test(`${algorithm} shades visible faces and keeps mark length fixed on the plot`, () => {
    const options = { ...defaultStlDither, algorithm, silhouette: false };
    const front = mesh(...face);
    const lit = projectStlDither(front, view, { ...options, intensity: 200 });
    assert.deepEqual(lit, []);
    const outline = projectStlDither(front, view, { ...options, intensity: 200, silhouette: defaultStlDither.silhouette });
    assert.equal(outline.length, 1);
    assert.deepEqual(outline[0][0], outline[0].at(-1));
    const dark = { ...options, intensity: 0 };
    assert.deepEqual(projectStlDither(mesh(), view, dark), []);
    const marks = projectStlDither(front, view, dark);
    assert.ok(marks.length > 0);
    assert.deepEqual(projectStlDither(mesh(...face, -.4, -.5, -.4, .4, .2, -.4, 0, -.1, .4), view, options), projectStlDither(front, view, options));
    for (const scale of [1, 2]) {
      const [[[ax, ay], [bx, by]]] = projectStlDither(front, view, dark, scale);
      assert.equal(ay, by);
      assert.ok(Math.abs((bx - ax) * scale / 10 - 70 / 1200) < 1e-9);
    }
  });
}
