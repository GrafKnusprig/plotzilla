import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { parseStl, type Mesh } from './stlMesh.ts';
import { createStlRenderer } from './stlRenderer.ts';

export type StlView = { yaw: number; pitch: number; zoom: number; x: number; y: number };

export const initialStlView: StlView = { yaw: -.6, pitch: .6, zoom: 1, x: 0, y: 0 };

export function StlViewer({ file, mesh: suppliedMesh, sharedMesh = false, initialView = initialStlView, onMeshChange, onViewChange }: { file: File; mesh?: Mesh; sharedMesh?: boolean; initialView?: StlView; onMeshChange?: (mesh: Mesh | undefined) => void; onViewChange?: (view: StlView) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof createStlRenderer> | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; pan: boolean } | null>(null);
  const [loadedMesh, setMesh] = useState<Mesh>();
  const mesh = sharedMesh ? suppliedMesh : loadedMesh;
  const [error, setError] = useState('');
  const [view, setViewState] = useState(initialView);
  const viewRef = useRef(view);
  function setView(next: StlView | ((current: StlView) => StlView)) {
    const value = typeof next === 'function' ? next(viewRef.current) : next;
    viewRef.current = value;
    setViewState(value);
    callbacks.current.onViewChange?.(value);
  }
  const callbacks = useRef({ onMeshChange, onViewChange });
  callbacks.current = { onMeshChange, onViewChange };

  useEffect(() => { callbacks.current.onMeshChange?.(mesh); }, [mesh]);
  useEffect(() => { callbacks.current.onViewChange?.(viewRef.current); }, []);

  useEffect(() => {
    let cancelled = false;
    setMesh(undefined); setError('');
    if (sharedMesh) return;
    // shortcut: 32 MiB bounds main-thread memory use, upgrade to streaming for larger files.
    if (file.size > 32 * 1024 * 1024) setError('STL preview supports files up to 32 MB.');
    else void file.arrayBuffer().then(buffer => { if (!cancelled) setMesh(parseStl(buffer)); }).catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load STL preview.'); });
    return () => { cancelled = true; };
  }, [file, sharedMesh]);
  useEffect(() => {
    if (!canvas.current || !mesh) return;
    try {
      const current = createStlRenderer(canvas.current, mesh);
      renderer.current = current;
      return () => { renderer.current = null; current.dispose(); };
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not initialize STL preview.');
    }
  }, [mesh]);
  useEffect(() => { renderer.current?.draw(view.yaw, view.pitch, view.zoom, view.x, view.y); }, [mesh, view]);
  useEffect(() => {
    const element = canvas.current;
    if (!element || !mesh) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      setView(current => ({ ...current, zoom: Math.max(.5, Math.min(3, current.zoom * Math.exp(-delta * .001))) }));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [mesh, error]);

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current?.id !== event.pointerId) return;
    const dx = event.clientX - drag.current.x, dy = event.clientY - drag.current.y;
    const pan = drag.current.pan;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, pan };
    const rect = event.currentTarget.getBoundingClientRect();
    setView(current => pan
      ? { ...current, x: current.x + 2 * dx / rect.width, y: current.y - 2 * dy / rect.height }
      : { ...current, yaw: current.yaw + dx * .01, pitch: current.pitch + dy * .01 });
  }
  function key(event: KeyboardEvent<HTMLCanvasElement>) {
    const delta: Record<string, [number, number]> = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.15], ArrowDown: [0, .15] };
    if (!delta[event.key]) return;
    event.preventDefault();
    const [yaw, pitch] = delta[event.key];
    setView(current => event.shiftKey
      ? { ...current, x: current.x + yaw, y: current.y - pitch }
      : { ...current, yaw: current.yaw + yaw, pitch: current.pitch + pitch });
  }
  return <section aria-labelledby="stl-viewer-title">
    <h3 id="stl-viewer-title">3D Object</h3>
    {error ? <p className="hint" role="status">{error}</p> : <>
      <canvas ref={canvas} className="stl-viewer" width={600} height={400} tabIndex={0} aria-label="3D object preview. Drag or use arrow keys to rotate; Shift-drag or Shift-arrow keys to pan; scroll to zoom." onKeyDown={key} onContextMenu={event => event.preventDefault()} onPointerDown={event => { if (event.button > 2) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, pan: event.shiftKey || event.button !== 0 }; }} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }} />
      {!mesh && <p className="hint" role="status">Loading 3D preview…</p>}
      <div className="tools"><button type="button" className="secondary icon-control" aria-label="Reset view" title="Reset view" disabled={!mesh} onClick={() => setView(initialStlView)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 1 2.6 6.4M3 12V5m0 7h7" /></svg></button></div>
    </>}
  </section>;
}
