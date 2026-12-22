import { previewBatches, transform, type Paths } from './plot.ts';
import { fillClosedLoops } from './trace.ts';

self.onmessage = ({ data }: MessageEvent<{ paths: Paths; scale: number; width: number; zigZag: boolean }>) => {
  try {
    const paths = fillClosedLoops(transform(data.paths, 0, 0, data.scale, 0), data.width, data.zigZag);
    self.postMessage({ paths, batches: previewBatches(paths) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not fill the traced outlines.' });
  }
};
