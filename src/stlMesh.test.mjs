import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStl } from './stlMesh.ts';

function binaryStl(count) {
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  view.setUint32(80, count, true);
  for (let i = 0; i < count; i++) {
    const offset = 84 + i * 50 + 12;
    [10, 20, 30, 12, 20, 30, 10, 22, 30].forEach((value, j) => view.setFloat32(offset + j * 4, value, true));
  }
  return buffer;
}

test('parses all triangles above the former limit and prepares centered positions and face normals', () => {
  const mesh = parseStl(binaryStl(150_001));
  assert.equal(mesh.vertices.length, 150_001 * 9);
  assert.deepEqual(Array.from(mesh.vertices.slice(0, 9)), [-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0]);
  assert.deepEqual(Array.from(mesh.normals.slice(-9)), [0, 0, 1, 0, 0, 1, 0, 0, 1]);
});

test('parses ASCII coordinates and rejects malformed, non-finite, and flat-point meshes', () => {
  const encode = text => new TextEncoder().encode(text).buffer;
  const mesh = parseStl(encode('solid x\nvertex 0 0 0\nvertex 1e1 0 0\nvertex 0 1e1 0\nendsolid'));
  assert.deepEqual(Array.from(mesh.normals), [0, 0, 1, 0, 0, 1, 0, 0, 1]);
  assert.throws(() => parseStl(encode('vertex 0 0 0')), /Could not read/);
  assert.throws(() => parseStl(encode('vertex 1e999 0 0 vertex 1 0 0 vertex 0 1 0')), /invalid coordinates/);
  assert.throws(() => parseStl(encode('vertex 1 1 1 vertex 1 1 1 vertex 1 1 1')), /no visible extent/);
  const invalid = binaryStl(1);
  new DataView(invalid).setFloat32(96, NaN, true);
  assert.throws(() => parseStl(invalid), /invalid coordinates/);
});
