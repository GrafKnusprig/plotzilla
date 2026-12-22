import { traceBitmap } from './trace.ts';

self.onmessage = ({ data }: MessageEvent<Parameters<typeof traceBitmap>>) => {
  try { self.postMessage({ paths: traceBitmap(...data) }); }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : 'Could not trace this image.' }); }
};
