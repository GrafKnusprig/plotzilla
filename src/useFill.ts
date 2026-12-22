import { useEffect, useRef, useState } from 'react';
import type { Paths } from './plot.ts';

export type FillJob = { id: string; paths: Paths; scale: number; width: number; zigZag: boolean };
type FillResult = { paths?: Paths; batches?: string[]; error?: string };
type Entry = { job: FillJob; result: FillResult };

export function sameFill(a: FillJob, b: FillJob) {
  return a.id === b.id && a.paths === b.paths && a.scale === b.scale && Object.is(a.width, b.width) && a.zigZag === b.zigZag;
}

export function useFill(jobs: readonly FillJob[]) {
  const [results, setResults] = useState(new Map<string, Entry>());
  const running = useRef<{ job: FillJob; worker: Worker } | null>(null);

  useEffect(() => () => { running.current?.worker.terminate(); running.current = null; }, []);
  useEffect(() => {
    const active = running.current;
    if (active && !jobs.some(job => sameFill(job, active.job))) {
      active.worker.terminate();
      running.current = null;
    }
    if ([...results.values()].some(entry => !jobs.some(job => sameFill(entry.job, job)))) {
      setResults(previous => new Map([...previous].filter(([, entry]) => jobs.some(job => sameFill(entry.job, job)))));
    }
    if (running.current) return;
    const job = jobs.find(job => {
      const ready = results.get(job.id);
      return !ready || !sameFill(job, ready.job);
    });
    if (!job) return;
    const timer = window.setTimeout(() => {
      const save = (result: FillResult) => setResults(previous => new Map(previous).set(job.id, { job, result }));
      try {
        const worker = new Worker(new URL('./fill.worker.ts', import.meta.url), { type: 'module' });
        running.current = { job, worker };
        const finish = (result: FillResult) => {
          if (running.current?.worker !== worker) return;
          worker.terminate();
          running.current = null;
          save(result);
        };
        worker.onmessage = (event: MessageEvent<FillResult>) => finish(event.data);
        worker.onerror = () => finish({ error: 'The fill worker stopped before finishing.' });
        worker.postMessage(job);
      } catch {
        running.current?.worker.terminate();
        running.current = null;
        save({ error: 'Could not start the fill worker.' });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [jobs, results]);
  return results;
}
