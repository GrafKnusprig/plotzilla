import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { makeProject, readProject } from './project.ts';

test('project ZIP preserves settings, generated artwork and original file bytes', async () => {
  const original = new File(['<svg/>'], 'drawing.svg', { type: 'image/svg+xml' });
  const setup = { settings: { width: 220 }, pause: false };
  const artwork = [{ name: 'Drawing', importedSvg: true, paths: [[[1, 2], [3, 4]]] }, { name: 'Text', text: 'Hello', paths: [] }];
  const bytes = await makeProject(setup, artwork, [original, undefined]);
  const restored = await readProject(new Blob([bytes]));
  assert.deepEqual(restored.setup, setup);
  assert.deepEqual(restored.artwork, artwork);
  assert.equal(restored.originals[0].name, original.name);
  assert.equal(restored.originals[0].type, original.type);
  assert.equal(await restored.originals[0].text(), await original.text());
  assert.equal(restored.originals[1], undefined);
});

test('project ZIP preserves 3D artwork and STL bytes', async () => {
  const original = new File([new Uint8Array([0, 1, 2, 255])], 'model.STL', { type: 'model/stl' });
  const artwork = [{ name: original.name, is3d: true, stlShader: 'dither', stlDither: { algorithm: 'bayer', cutoff: 150, density: 100, mark: 10, intensity: 100, silhouette: true }, paths: [], x: 100, y: 100, scale: 1, angle: 0 }];
  const bytes = await makeProject({ settings: {} }, artwork, [original]);
  const restored = await readProject(new Blob([bytes]));
  assert.deepEqual(restored.artwork, artwork);
  assert.equal(restored.originals[0].name, original.name);
  assert.equal(restored.originals[0].type, original.type);
  assert.deepEqual(new Uint8Array(await restored.originals[0].arrayBuffer()), new Uint8Array(await original.arrayBuffer()));
});

test('project ZIP preserves independent image effect, algorithm, and trace IDs', async () => {
  const artwork = [{ effect: 'dither', effectAlgorithm: 'floyd-steinberg', traceMode: 'dither', paths: [] }];
  const bytes = await makeProject({ settings: {} }, artwork, [undefined]);
  assert.deepEqual((await readProject(new Blob([bytes]))).artwork, artwork);
});

test('project import rejects ZIPs without a compatible manifest or referenced original', async () => {
  const archive = files => new Blob([zipSync(files)]);
  const manifest = { format: 'plotzilla', version: 2, setup: { settings: {} }, artwork: [{}], assets: [{ path: 'artwork/0.svg', name: 'art.svg', type: 'image/svg+xml' }] };
  const zipManifest = value => archive({ 'plotzilla.json': strToU8(JSON.stringify(value)) });
  await assert.rejects(readProject(archive({ 'notes.txt': strToU8('Not a project') })), /missing plotzilla.json/);
  await assert.rejects(readProject(zipManifest({ ...manifest, version: 1 })), /Incompatible/);
  await assert.rejects(readProject(zipManifest(manifest)), /missing an original artwork file/);
});
