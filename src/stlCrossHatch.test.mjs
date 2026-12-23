import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCrossHatch, projectStlCrossHatch } from './stlCrossHatch.ts';

const view = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0, width: 600, height: 400 };
const face = [-.4, .25, -.4, .4, .25, -.4, 0, .25, .4];
const mesh = (...vertices) => ({ vertices: new Float32Array(vertices) });
const options = { ...defaultCrossHatch, silhouette: false, hatch: { ...defaultCrossHatch.hatch, thirdLayer: 1, fourthLayer: 1 } };

test('cross hatch uses camera-space shading and ignores occluded faces', () => {
  const front = mesh(...face);
  assert.deepEqual(projectStlCrossHatch(front, view, options), []);
  const tilted = mesh(-.4, .4, -.4, .4, -.4, -.4, 0, 0, .4);
  assert.ok(projectStlCrossHatch(tilted, view, options).length > 0);
  const dark = { ...options, intensity: 0 };
  const paths = projectStlCrossHatch(front, view, dark);
  const directions = new Set(paths.map(([[ax, ay], [bx, by]]) => Math.round(Math.atan2(ay - by, bx - ax) * 180 / Math.PI)));
  assert.deepEqual([...directions], [0, 90, 45, 135]);
  const hidden = mesh(...face, -.4, -.5, -.4, .4, .2, -.4, 0, -.1, .4);
  assert.deepEqual(projectStlCrossHatch(hidden, view, options), []);
});

test('cross hatch can outline a lit face or hatch only behind it', () => {
  const front = mesh(...face);
  const outlined = projectStlCrossHatch(front, view, { ...options, silhouette: true });
  assert.equal(outlined.length, 1);
  assert.deepEqual(outlined[0][0], outlined[0].at(-1));
  const background = projectStlCrossHatch(front, view, { ...options, background: true });
  const center = background.filter(([[, y]]) => y === 200);
  assert.equal(center.length, 2);
  assert.ok(center[0][1][0] < 300 && center[1][0][0] > 300);
  assert.ok(background.every(([[, y], [, endY]]) => y === endY));
  const enlarged = projectStlCrossHatch(mesh(), view, { ...options, background: true }, 2);
  assert.equal(enlarged.length, 81);
  assert.equal(Math.abs(enlarged[1][0][1] - enlarged[0][0][1]) * 2 / 10, options.hatch.spacing);
});
