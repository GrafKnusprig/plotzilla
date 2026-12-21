import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const project = fileURLToPath(new URL('.', import.meta.url));
const setup = join(project, '.handwriting');
const pythonArchive = 'https://api.nuget.org/v3-flatcontainer/python/3.6.8/python.3.6.8.nupkg';
const pythonSha256 = 'aeb904815ae240982d033be12f8629d0a00113b7c450bbbdd2e9adfb7e7f2acd';
const upstream = 'https://github.com/sjvasquez/handwriting-synthesis.git';
const revision = '5f58984c3bc793bd8930bad7012cd2008d4a4a66';
const localhost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

function run(command, args) {
  console.log(`[handwriting] ${command} ${args.join(' ')}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: project, stdio: 'inherit', signal: AbortSignal.timeout(600_000) });
    child.once('error', error => reject(new Error(`${command}: ${error.message}`)));
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} failed (${code ?? signal}). See the Plotzilla terminal.`)));
  });
}

async function install() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Automatic setup requires Windows x64. See planning/handwriting.md for manual setup.');
  }
  await mkdir(setup, { recursive: true });
  const runtime = join(setup, 'runtime');
  const model = join(setup, 'model');
  const python = join(runtime, 'tools', 'python.exe');
  if (!existsSync(join(runtime, 'installed'))) {
    const staging = await mkdtemp(join(setup, 'runtime-'));
    try {
      const response = await fetch(pythonArchive, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`Python download failed (HTTP ${response.status}).`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (createHash('sha256').update(bytes).digest('hex') !== pythonSha256) throw new Error('Python download checksum mismatch.');
      const archive = join(staging, 'python.nupkg');
      await writeFile(archive, bytes);
      const windowsTar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
      await run(windowsTar, ['-xf', archive, '-C', staging]);
      await rm(archive);
      const executable = join(staging, 'tools', 'python.exe');
      await run(executable, ['-m', 'ensurepip']);
      await run(executable, ['-m', 'pip', 'install', '--disable-pip-version-check', 'pip==21.3.1']);
      await run(executable, ['-m', 'pip', 'install', '--disable-pip-version-check', '--only-binary=:all:',
        '--no-binary=termcolor,gast,html5lib', 'termcolor==1.1.0', 'gast==0.2.2',
        'tensorflow==1.6.0', 'tensorboard==1.6.0', 'protobuf==3.19.6', 'numpy==1.16.6', 'scipy==1.2.3',
        'matplotlib==3.0.3', 'pandas==0.24.2', 'scikit-learn==0.20.4', 'svgwrite==1.4.3']);
      await run(executable, ['-c', 'import tensorflow; print(tensorflow.__version__)']);
      await writeFile(join(staging, 'installed'), '');
      await rename(staging, runtime);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  if (!existsSync(join(model, 'demo.py'))) {
    const staging = await mkdtemp(join(setup, 'model-'));
    try {
      await run('git', ['-C', staging, 'init', '--quiet']);
      await run('git', ['-C', staging, 'fetch', '--depth=1', upstream, revision]);
      await run('git', ['-C', staging, 'checkout', '--quiet', '--detach', 'FETCH_HEAD']);
      await rename(staging, model);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  return { python, model };
}

async function bridgeReady() {
  try {
    const response = await fetch('http://127.0.0.1:8787/health', { signal: AbortSignal.timeout(750) });
    return response.ok && (await response.json()).service === 'plotzilla-handwriting';
  } catch { return false; }
}

function handwritingSetup() {
  let pending, bridge, closing = false;
  async function start() {
    if (await bridgeReady()) return;
    const { python, model } = await install();
    if (closing) throw new Error('Plotzilla is shutting down.');
    bridge = spawn(python, [join(project, 'handwriting_bridge.py'), model], { cwd: project, stdio: 'inherit' });
    let failure;
    bridge.once('error', error => { failure = error.message; });
    bridge.once('exit', (code, signal) => { failure = `Handwriting bridge exited (${code ?? signal}). Check the Plotzilla terminal.`; });
    for (let attempt = 0; attempt < 120; attempt++) {
      if (failure) throw new Error(failure);
      if (await bridgeReady()) return;
      await delay(500);
    }
    bridge.kill();
    throw new Error('The handwriting bridge did not start in time. Check the Plotzilla terminal.');
  }
  return {
    name: 'plotzilla-local-handwriting-setup',
    configureServer(server) {
      server.httpServer?.once('close', () => { closing = true; bridge?.kill(); });
      server.middlewares.use('/__plotzilla/handwriting/install', async (req, res) => {
        const send = (status, data) => {
          res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(data));
        };
        if (req.method !== 'POST') return send(405, { error: 'Use the Install handwriting button.' });
        const { host, origin } = req.headers;
        if (!localhost.test(host ?? '') || origin !== `http://${host}` || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
            req.headers['x-plotzilla-action'] !== 'install-handwriting') {
          return send(403, { error: 'Open Plotzilla from localhost to install handwriting.' });
        }
        try {
          pending ??= start().finally(() => { pending = undefined; });
          await pending;
          send(200, { ready: true });
        } catch (error) {
          send(500, { error: error instanceof Error ? error.message : 'Handwriting setup failed.' });
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [handwritingSetup()],
  server: { watch: { ignored: ['**/.handwriting/**'] } },
});
