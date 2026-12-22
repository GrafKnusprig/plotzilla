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

test('project import rejects ZIPs without a compatible manifest or referenced original', async () => {
  const archive = files => new Blob([zipSync(files)]);
  const manifest = { format: 'plotzilla', version: 1, setup: { settings: {} }, artwork: [{}], assets: [{ path: 'artwork/0.svg', name: 'art.svg', type: 'image/svg+xml' }] };
  const zipManifest = value => archive({ 'plotzilla.json': strToU8(JSON.stringify(value)) });
  await assert.rejects(readProject(archive({ 'notes.txt': strToU8('Not a project') })), /missing plotzilla.json/);
  await assert.rejects(readProject(zipManifest({ ...manifest, version: 2 })), /Incompatible/);
  await assert.rejects(readProject(zipManifest(manifest)), /missing an original artwork file/);
});
