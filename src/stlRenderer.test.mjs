import test from 'node:test';
import assert from 'node:assert/strict';
import { createStlRenderer } from './stlRenderer.ts';

test('renderer applies pan independently of zoom and rotation', () => {
  const uniforms = {};
  const gl = new Proxy({
    createShader: () => ({}), createProgram: () => ({}), createBuffer: () => ({}),
    getShaderParameter: () => true, getProgramParameter: () => true,
    getUniformLocation: (_, name) => name, getAttribLocation: () => 0,
    uniform2f: (name, x, y) => { uniforms[name] = [x, y]; },
  }, { get: (target, key) => key in target ? target[key] : typeof key === 'string' && key === key.toUpperCase() ? 1 : () => {} });
  const canvas = { width: 600, height: 400, getContext: () => gl };
  const renderer = createStlRenderer(canvas, { vertices: new Float32Array(9), normals: new Float32Array(9) });
  renderer.draw(.2, .4, 2, .3, -.5);
  assert.deepEqual(uniforms.angles, [.2, .4]);
  assert.deepEqual(uniforms.offset, [.3, -.5]);
  assert.ok(uniforms.scale[0] > 0 && uniforms.scale[1] > 0);
  renderer.dispose();
});
