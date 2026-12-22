export type Mesh = { vertices: Float32Array; normals: Float32Array };

export function parseStl(buffer: ArrayBuffer): Mesh {
  const view = new DataView(buffer);
  let vertices: Float32Array;
  const count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
  if (count > 0 && 84 + count * 50 === buffer.byteLength) {
    vertices = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) for (let j = 0; j < 9; j++) vertices[i * 9 + j] = view.getFloat32(84 + i * 50 + 12 + j * 4, true);
  } else {
    const text = new TextDecoder().decode(buffer);
    const number = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
    const pattern = new RegExp(`\\bvertex\\s+(${number})\\s+(${number})\\s+(${number})`, 'gi');
    const values: number[] = [];
    for (const match of text.matchAll(pattern)) values.push(Number(match[1]), Number(match[2]), Number(match[3]));
    if (!values.length || values.length % 9) throw new Error('Could not read STL triangles.');
    vertices = new Float32Array(values);
  }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i++) {
    const value = vertices[i], axis = i % 3;
    if (!Number.isFinite(value)) throw new Error('STL contains invalid coordinates.');
    min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value);
  }
  const size = Math.max(...max.map((value, i) => value - min[i]));
  if (!Number.isFinite(size) || size <= 0) throw new Error('STL has no visible extent.');
  const center = min.map((value, i) => (value + max[i]) / 2);
  for (let i = 0; i < vertices.length; i++) vertices[i] = (vertices[i] - center[i % 3]) / size;
  const normals = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i += 9) {
    const ax = vertices[i + 3] - vertices[i], ay = vertices[i + 4] - vertices[i + 1], az = vertices[i + 5] - vertices[i + 2];
    const bx = vertices[i + 6] - vertices[i], by = vertices[i + 7] - vertices[i + 1], bz = vertices[i + 8] - vertices[i + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const length = Math.hypot(nx, ny, nz) || 1;
    for (let j = 0; j < 9; j += 3) { normals[i + j] = nx / length; normals[i + j + 1] = ny / length; normals[i + j + 2] = nz / length; }
  }
  return { vertices, normals };
}
