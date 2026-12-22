import type { Mesh } from './stlMesh.ts';

export function createStlRenderer(canvas: HTMLCanvasElement, mesh: Mesh) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) throw new Error('STL preview requires WebGL.');
  const vertexSource = `
    attribute vec3 position;
    attribute vec3 normal;
    uniform vec2 angles;
    uniform vec2 scale;
    uniform vec2 offset;
    varying float light;
    vec3 rotate(vec3 p) {
      float cy = cos(angles.x), sy = sin(angles.x), cp = cos(angles.y), sp = sin(angles.y);
      float horizontal = p.x * cy - p.y * sy, depth = p.x * sy + p.y * cy;
      return vec3(horizontal, p.z * cp - depth * sp, p.z * sp + depth * cp);
    }
    void main() {
      vec3 p = rotate(position);
      vec3 n = rotate(normal);
      light = 0.35 + 0.65 * abs(dot(n, vec3(-0.3, 0.4, 0.866)));
      gl_Position = vec4(p.xy * scale + offset, -p.z * 0.5, 1.0);
    }
  `;
  const fragmentSource = `
    precision mediump float;
    varying float light;
    void main() { gl_FragColor = vec4(vec3(220.0, 180.0, 130.0) / 255.0 * light, 1.0); }
  `;
  function shader(type: number, source: string) {
    const result = gl!.createShader(type);
    if (!result) throw new Error('Could not initialize STL preview.');
    gl!.shaderSource(result, source); gl!.compileShader(result);
    if (!gl!.getShaderParameter(result, gl!.COMPILE_STATUS)) { gl!.deleteShader(result); throw new Error('Could not compile STL preview shader.'); }
    return result;
  }
  const vertex = shader(gl.VERTEX_SHADER, vertexSource), fragment = shader(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error('Could not initialize STL preview.');
  gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
  gl.deleteShader(vertex); gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); throw new Error('Could not link STL preview shader.'); }
  gl.useProgram(program);
  const buffers: WebGLBuffer[] = [];
  for (const [name, data] of [['position', mesh.vertices], ['normal', mesh.normals]] as const) {
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error('Could not allocate STL preview buffer.');
    buffers.push(buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location); gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
  }
  gl.enable(gl.DEPTH_TEST);
  const angles = gl.getUniformLocation(program, 'angles'), scale = gl.getUniformLocation(program, 'scale'), offset = gl.getUniformLocation(program, 'offset');
  return {
    draw(yaw: number, pitch: number, zoom: number, x: number, y: number) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(angles, yaw, pitch);
      const factor = Math.min(canvas.width, canvas.height) * 1.36 * zoom;
      gl.uniform2f(scale, factor / canvas.width, factor / canvas.height);
      gl.uniform2f(offset, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.vertices.length / 3);
    },
    dispose() { for (const buffer of buffers) gl.deleteBuffer(buffer); gl.deleteProgram(program); },
  };
}
