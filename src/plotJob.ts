import type { preparePlot } from './plot.ts';

export type PlotJob = Parameters<typeof preparePlot>;
export type PlotResult = { seconds: number; gcode: string } | { error: string };

export function startPlotJob(job: PlotJob, done: (result: PlotResult) => void) {
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL('./plot.worker.ts', import.meta.url), { type: 'module' });
    const finish = (result: PlotResult) => {
      worker?.terminate();
      done(result);
    };
    worker.onmessage = (event: MessageEvent<PlotResult>) => finish(event.data);
    worker.onerror = () => finish({ error: 'The plot worker stopped before finishing.' });
    worker.postMessage(job);
  } catch {
    worker?.terminate();
    done({ error: 'Could not start the plot worker.' });
  }
  return () => worker?.terminate();
}
