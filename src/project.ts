import { strFromU8, strToU8, unzip, zip, type Zippable } from 'fflate';
import type { Paths } from './plot.ts';

const limit = 128 * 1024 * 1024;
const manifestName = 'plotzilla.json';
const projectVersion = 2;
const assetName = /^artwork\/\d+(?:\.[a-z0-9]{1,12})?$/i;

export const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export function validPaths(value: unknown): value is Paths {
  return Array.isArray(value) && value.every(path => Array.isArray(path) && path.length >= 2 && path.every(point =>
    Array.isArray(point) && point.length === 2 && point.every(finite)));
}

export async function makeProject(setup: unknown, artwork: unknown[], originals: (File | undefined)[]) {
  const files: Zippable = {};
  const assets = await Promise.all(originals.map(async (file, i) => {
    if (!file) return null;
    const extension = file.name.match(/\.[a-z0-9]{1,12}$/i)?.[0] ?? '';
    const path = `artwork/${i}${extension}`;
    files[path] = [new Uint8Array(await file.arrayBuffer()), { level: 0 }];
    return { path, name: file.name, type: file.type };
  }));
  const manifest = strToU8(JSON.stringify({ format: 'plotzilla', version: projectVersion, setup, artwork, assets }));
  if (originals.reduce((size, file) => size + (file?.size ?? 0), manifest.length) > limit) {
    throw new Error('Unpacked project exceeds 128 MB.');
  }
  files[manifestName] = manifest;
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => zip(files, (error, bytes) => error ? reject(error) : resolve(new Uint8Array(bytes))));
}

export async function readProject(file: Blob) {
  if (file.size > limit) throw new Error('Project ZIP exceeds 128 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let total = 0;
  let tooLarge = false;
  const files = await new Promise<Record<string, Uint8Array>>((resolve, reject) => unzip(bytes, {
    filter: entry => {
      if (entry.name !== manifestName && !assetName.test(entry.name)) return false;
      total += entry.originalSize;
      if (total > limit) { tooLarge = true; return false; }
      return true;
    },
  }, (error, entries) => error ? reject(error) : resolve(entries)));
  if (tooLarge) throw new Error('Unpacked project exceeds 128 MB.');
  if (!files[manifestName]) throw new Error('ZIP is missing plotzilla.json.');
  const manifest: unknown = JSON.parse(strFromU8(files[manifestName]));
  if (!record(manifest) || manifest.format !== 'plotzilla' || manifest.version !== projectVersion) throw new Error('Incompatible Plotzilla project version.');
  if (!record(manifest.setup) || !record(manifest.setup.settings) || !Array.isArray(manifest.artwork) || !Array.isArray(manifest.assets) || manifest.assets.length !== manifest.artwork.length) {
    throw new Error('Invalid Plotzilla project manifest.');
  }
  const originals = manifest.assets.map((asset: unknown) => {
    if (asset === null) return undefined;
    if (!record(asset) || typeof asset.path !== 'string' || !assetName.test(asset.path) || !files[asset.path] || typeof asset.name !== 'string' || typeof asset.type !== 'string') {
      throw new Error('Project is missing an original artwork file.');
    }
    return new File([new Uint8Array(files[asset.path])], asset.name, { type: asset.type });
  });
  return { setup: manifest.setup, artwork: manifest.artwork as unknown[], originals };
}
