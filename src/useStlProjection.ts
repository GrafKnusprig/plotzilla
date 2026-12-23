import { useEffect, useRef, useState } from 'react';
import type { Paths } from './plot.ts';
import type { Mesh } from './stlMesh.ts';
import type { StlView } from './StlViewer.tsx';

import type { CrossHatch } from './stlCrossHatch.ts';
import type { StlDither } from './stlDither.ts';
import type { LineArt } from './stlLineArt.ts';

export type StlProjectionJob = { id: string; file: File; view: StlView; tolerance: number; penWidth: number; scale: number; lineArt?: LineArt; crossHatch?: CrossHatch; dither?: StlDither; key: string };
type Entry = { id: string; key: string; paths?: Paths; mesh?: Mesh; error?: string };

export function useStlProjection(jobs: StlProjectionJob[]) {
  const [results, setResults] = useState(new Map<string, Entry>());
  const [failure, setFailure] = useState<string>();
  const worker = useRef<Worker | null>(null);
  const busy = useRef(false);
  const latest = useRef(jobs);
  latest.current = jobs;

  useEffect(() => {
    try {
      const current = new Worker(new URL('./stlProjection.worker.ts', import.meta.url), { type: 'module' });
      worker.current = current;
      current.onmessage = (event: MessageEvent<Entry>) => {
        busy.current = false;
        const result = event.data;
        if (latest.current.some(job => job.id === result.id)) {
          setResults(previous => {
            const next = new Map(previous);
            next.set(result.id, { ...result, mesh: result.mesh ?? previous.get(result.id)?.mesh });
            return next;
          });
        } else setResults(previous => new Map(previous));
      };
      current.onerror = () => { busy.current = false; setFailure('The STL projection worker stopped unexpectedly.'); current.terminate(); worker.current = null; };
      current.onmessageerror = () => { busy.current = false; setFailure('Could not receive the STL projection.'); current.terminate(); worker.current = null; };
      return () => { current.terminate(); worker.current = null; busy.current = false; };
    } catch { setFailure('Could not start the STL projection worker.'); }
  }, []);

  const activeIds = JSON.stringify(jobs.map(job => job.id));
  useEffect(() => {
    const active: string[] = JSON.parse(activeIds);
    try { worker.current?.postMessage({ active }); }
    catch { setFailure('Could not update the STL projection worker.'); }
    setResults(previous => {
      if ([...previous.keys()].every(id => active.includes(id))) return previous;
      return new Map([...previous].filter(([id]) => active.includes(id)));
    });
  }, [activeIds]);

  useEffect(() => {
    if (failure || busy.current || !worker.current) return;
    const job = jobs.find(job => results.get(job.id)?.key !== job.key);
    if (!job) return;
    busy.current = true;
    try { worker.current.postMessage({ job, active: jobs.map(item => item.id) }); }
    catch { busy.current = false; setFailure('Could not send the STL projection to the worker.'); }
  }, [jobs, results, failure]);

  return { results, failure };
}
