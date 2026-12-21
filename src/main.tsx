import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { bounds, defaultStartGcode, dragRotation, presets, previewBatches, reachableArea, sample, transform, type Paths, type Point, type Settings } from './plot.ts';
import { effectLimits, effectOptions, effects, importRaster, rasterPaths, type Effect, type EffectOptions, type Raster } from './raster.ts';
import { alignments, defaultFontSize, fitTextBox, textPaths, unsupportedText, wrapText, type Alignment } from './text.ts';
import { generateHandwriting, handwritingPaths, handwritingStyles, HandwritingUnavailable, installHandwriting } from './handwriting.ts';
import { importSvg } from './svg.ts';
import { defaultPenWidth, pathsToSvg, traceBitmap } from './trace.ts';
import { sameFill, useFill } from './useFill.ts';
import { startPlotJob, type PlotJob, type PlotResult } from './plotJob.ts';
import './style.css';

type Preset = keyof typeof presets;
const initial: Settings = {
  width: 200, height: 200, x: 0, y: 0, offsetX: 0, offsetY: 0,
  up: NaN, down: NaN, drawFeed: 600, travelFeed: 1800, zFeed: 300,
};

type Artwork = { id: string; name: string; paths: Paths; text?: string; alignment?: Alignment; wrap?: boolean; textWidth?: number; textHeight?: number; handwritingStyle?: number; handwriting?: Paths[]; handwritingText?: string; raster?: Raster; rasterFile?: File; traced?: boolean; traceCutoff?: number; traceFill?: boolean; penWidth?: number; effect?: Effect; cutoff?: number; options?: EffectOptions; x: number; y: number; scale: number; angle: number };
const example: Artwork = { id: 'sample', name: 'Sample rosette', paths: transform(sample, -50, -50, 1, 0), x: 100, y: 100, scale: 1, angle: 0 };
const anchors = ['First stroke', 'Bottom left', 'Bottom right', 'Top left', 'Top right', 'Center', 'Pick on preview'] as const;
type Anchor = typeof anchors[number];
type HandleMode = 'Resize' | 'Rotate';
const panels = ['Machine', 'Artwork', 'Job start', 'G-code'] as const;
const storageKey = 'plotzilla.setup.v1';
const wholeBed = { zoom: 1, x: 0, y: 0 };

function downloadFile(contents: string, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadSetup() {
  const defaults = {
    preset: 'Universal G-Code' as Preset, custom: false, settings: { ...initial },
    anchor: 'First stroke' as Anchor, picked: undefined as Point | undefined, pause: false, dynamicPen: false, endpointDwells: false, dwellMin: 100, dwellMax: 100,
    snippets: { start: defaultStartGcode, end: '' }, effect: 'Threshold' as Effect, cutoff: 150, options: effectOptions(),
  };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!saved) return defaults;
    if (Object.hasOwn(presets, saved.preset)) defaults.preset = saved.preset;
    if (anchors.includes(saved.anchor)) defaults.anchor = saved.anchor;
    if (effects.includes(saved.effect)) defaults.effect = saved.effect;
    if (Number.isFinite(saved.cutoff) && saved.cutoff >= 1 && saved.cutoff <= 254) defaults.cutoff = saved.cutoff;
    defaults.options = effectOptions(saved.options);
    defaults.custom = saved.custom === true;
    defaults.pause = saved.pause === true;
    defaults.dynamicPen = saved.dynamicPen === true;
    defaults.endpointDwells = saved.endpointDwells === true;
    for (const key of ['dwellMin', 'dwellMax'] as const) {
      const value = saved[key] ?? saved.dwellMs;
      if (Number.isInteger(value) && value >= 1 && value <= 10000) defaults[key] = value;
    }
    for (const key of Object.keys(initial) as (keyof Settings)[]) {
      const value = saved.settings?.[key];
      if (value === null || Number.isFinite(value)) defaults.settings[key] = value ?? NaN;
    }
    if (Array.isArray(saved.picked) && saved.picked.length === 2 && saved.picked.every(Number.isFinite)) defaults.picked = saved.picked;
    for (const key of ['start', 'end'] as const) {
      if (typeof saved.snippets?.[key] === 'string') defaults.snippets[key] = saved.snippets[key];
    }
  } catch { /* Storage is optional. */ }
  return defaults;
}

function laidOutText(item: Artwork) {
  const text = item.text ?? '';
  return item.wrap ? wrapText(text, item.textWidth ?? 80, item.scale * defaultFontSize) : text;
}


function formatDuration(seconds: number) {
  const total = Math.ceil(seconds);
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${s} s` : `${s} s`;
}

function App() {
  const [saved] = useState(loadSetup);
  const [panel, setPanel] = useState<typeof panels[number]>('Machine');
  const [preset, setPreset] = useState(saved.preset);
  const [custom, setCustom] = useState(saved.custom);
  const [settings, setSettings] = useState(saved.settings);
  const [width, height] = custom ? [settings.width, settings.height] : presets[preset];

  const [art, setArt] = useState<Artwork[]>([example]);
  const [selected, setSelected] = useState(example.id);
  const [handleMode, setHandleMode] = useState<HandleMode>('Resize');
  const [anchor, setAnchor] = useState(saved.anchor);
  const [picked, setPicked] = useState(saved.picked);
  const [picking, setPicking] = useState(false);
  const [pause, setPause] = useState(saved.pause);
  const [dynamicPen, setDynamicPen] = useState(saved.dynamicPen);
  const [endpointDwells, setEndpointDwells] = useState(saved.endpointDwells);
  const [dwellMin, setDwellMin] = useState(saved.dwellMin);
  const [dwellMax, setDwellMax] = useState(saved.dwellMax);
  const [snippets, setSnippets] = useState(saved.snippets);
  const [{ effect, cutoff, options }, setEffectDefaults] = useState({ effect: saved.effect, cutoff: saved.cutoff, options: saved.options });
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ preset, custom, settings, anchor, picked, pause, dynamicPen, endpointDwells, dwellMin, dwellMax, snippets, effect, cutoff, options }));
    } catch { /* The workspace still works without local storage. */ }
  }, [preset, custom, settings, anchor, picked, pause, dynamicPen, endpointDwells, dwellMin, dwellMax, snippets, effect, cutoff, options]);
  const [importing, setImporting] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [tracing, setTracing] = useState<string>();
  const [traceError, setTraceError] = useState<{ id: string; message: string }>();
  const [converting, setConverting] = useState<string>();
  const [installingHandwriting, setInstallingHandwriting] = useState(false);
  const [handwritingError, setHandwritingError] = useState<{ id: string; message: string; offerInstall: boolean }>();
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState(wholeBed);
  const [panning, setPanning] = useState(false);
  const [rotating, setRotating] = useState(false);
  const pan = useRef<{ id: number; inverse: DOMMatrix; start: DOMPoint; view: typeof wholeBed } | null>(null);
  const drag = useRef<{ id: number; item: Artwork; start: Point; screen: Point; mode: HandleMode | 'Move'; toggle: boolean; moved: boolean } | null>(null);
  const bedValid = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
  const previewValid = bedValid && Number.isFinite(settings.offsetX) && Number.isFinite(settings.offsetY);
  useEffect(() => {
    const element = svg.current;
    if (!previewValid || !element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      if (drag.current || pan.current) return;
      const matrix = element.getScreenCTM();
      if (!matrix) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      const box = element.viewBox.baseVal;
      const fx = (point.x - box.x) / box.width, fy = (point.y - box.y) / box.height;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      setView(current => {
        const zoom = Math.max(1, Math.min(8, current.zoom * Math.exp(-delta * .002)));
        if (zoom === 1) return wholeBed;
        if (zoom === current.zoom) return current;
        const shift = 1 / current.zoom - 1 / zoom;
        const limit = 1 - 1 / zoom;
        return {
          zoom,
          x: Math.max(0, Math.min(limit, current.x + fx * shift)),
          y: Math.max(0, Math.min(limit, current.y + fy * shift)),
        };
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [previewValid]);
  const fillJobs = useMemo(() => art.filter(item => item.traced && item.traceFill).map(item => ({
    id: item.id, paths: item.paths, scale: item.scale, width: item.penWidth ?? defaultPenWidth,
  })), [art]);
  const fills = useFill(fillJobs);
  const drawings = useMemo(() => art.map(item => {
    let paths = item.paths;
    if (item.text !== undefined) {
      const alignment = item.alignment ?? 'Left';
      paths = item.handwriting ? handwritingPaths(item.handwriting, alignment) : textPaths(laidOutText(item), alignment);
    }
    let local = transform(paths, 0, 0, item.scale, 0);
    const ink = bounds(local);
    let penWidth: number | undefined;
    const fillJob = fillJobs.find(job => job.id === item.id);
    const entry = fills.get(item.id);
    const fill = fillJob && entry && sameFill(fillJob, entry.job) ? entry.result : undefined;
    const fillPending = !!fillJob && !fill;
    if (fill?.paths) penWidth = fillJob?.width;
    let w = ink.right - ink.left, h = ink.top - ink.bottom;
    let overflow = false;
    const wrapped = item.text !== undefined && item.wrap && !item.handwriting;
    if (wrapped) {
      w = item.textWidth ?? 80;
      h = item.textHeight ?? 35;
      const layout = fitTextBox(local, w, h, item.alignment ?? 'Left');
      local = layout.paths;
      overflow = layout.overflow;
    }
    if (!paths.length && item.raster) {
      const factor = 70 * item.scale / Math.max(item.raster.width, item.raster.height);
      w = item.raster.width * factor;
      h = item.raster.height * factor;
    }
    const source = transform(fill?.paths ? [...local, ...fill.paths] : local, item.x, item.y, 1, item.angle);
    const cx = wrapped || !paths.length ? 0 : (ink.left + ink.right) / 2;
    const cy = wrapped || !paths.length ? 0 : (ink.bottom + ink.top) / 2;
    const hw = Math.max(.25, w / 2), hh = Math.max(.25, h / 2);
    const frame = wrapped || paths.length || item.raster ? transform([[[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]]], item.x, item.y, 1, item.angle)[0] : undefined;
    return { item, source, frame, overflow, w, h, penWidth, fillError: fill?.error, fillPending, batches: [...previewBatches(local), ...(fill?.batches ?? [])] };
  }), [art, fillJobs, fills]);
  const allPaths = useMemo(() => drawings.flatMap(drawing => drawing.source), [drawings]);
  const reach = reachableArea({ ...settings, width, height });
  const reachableCutout = reach.right > reach.left && reach.top > reach.bottom
    ? `M ${reach.left} ${height - reach.top} H ${reach.right} V ${height - reach.bottom} H ${reach.left} Z` : '';
  const box = bounds(allPaths);
  const start = allPaths.length && previewValid ? startPoint(anchor, box, allPaths[0][0], picked) : undefined;
  const fillPending = drawings.some(drawing => drawing.fillPending);
  const request = useMemo((): { job?: PlotJob; error?: string } => {
    const fillError = drawings.find(drawing => drawing.fillError)?.fillError;
    if (fillError) return { error: fillError };
    if (fillPending || !allPaths.length) return {};
    if (drawings.some(drawing => drawing.overflow)) return { error: 'Text extends outside its box. Enlarge the box or reduce the font size.' };
    if (anchor === 'Pick on preview' && !start) return { error: 'Pick a start point or enter its coordinates.' };
    return { job: [allPaths, { ...settings, width, height }, anchor === 'First stroke' && !pause ? undefined : start, pause, snippets, dynamicPen, endpointDwells, dwellMin, dwellMax, false] };
  }, [drawings, fillPending, allPaths, settings, width, height, anchor, start?.[0], start?.[1], pause, snippets, dynamicPen, endpointDwells, dwellMin, dwellMax]);
  const [estimate, setEstimate] = useState<{ job: PlotJob; result: PlotResult }>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const cancelExport = useRef<() => void>(undefined);
  useEffect(() => () => cancelExport.current?.(), []);
  useEffect(() => {
    const job = request.job;
    if (!job) return;
    let cancel: (() => void) | undefined;
    const timer = window.setTimeout(() => { cancel = startPlotJob(job, result => setEstimate({ job, result })); }, 120);
    return () => { window.clearTimeout(timer); cancel?.(); };
  }, [request.job]);
  const result = estimate?.job === request.job ? estimate?.result : undefined;
  const seconds = result && 'seconds' in result ? result.seconds : undefined;
  const plotError = request.error ?? (result && 'error' in result ? result.error : undefined);

  function addText() {
    const id = crypto.randomUUID();
    const text = 'Text';
    setArt(previous => [...previous.filter(item => item.id !== example.id), {
      id, name: text, text, paths: [], x: bedValid ? width / 2 : 100,
      y: bedValid ? height / 2 : 100, scale: 1, angle: 0,
    }]);
    setSelected(id);
    setHandleMode('Resize');
    setPanel('Artwork');
  }

  async function convertText(item: Artwork, install = false) {
    if (!item.text?.trim() || converting) return;
    setConverting(item.id);
    setHandwritingError(undefined);
    setInstallingHandwriting(install);
    try {
      if (install) {
        await installHandwriting();
        setInstallingHandwriting(false);
      }
      const handwritingText = item.handwritingText ?? laidOutText(item);
      const handwriting = await generateHandwriting(handwritingText, item.handwritingStyle ?? 9);
      setArt(previous => previous.map(current => current.id === item.id ? { ...current, handwriting, handwritingText } : current));
    } catch (error) {
      setHandwritingError({ id: item.id, message: error instanceof Error ? error.message : 'Handwriting setup or conversion failed.', offerInstall: install || error instanceof HandwritingUnavailable });
    } finally {
      setConverting(undefined);
      setInstallingHandwriting(false);
    }
  }

  async function loadImages(files: File[]) {
    setImporting(true);
    const loaded: Artwork[] = [], errors: string[] = [];
    for (const file of files) {
      try {
        const vector = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
        const raster = vector ? undefined : await importRaster(file);
        const paths = raster ? rasterPaths(raster, effect, cutoff, options) : await importSvg(file);
        const index = loaded.length;
        loaded.push({ id: crypto.randomUUID(), name: file.name, paths, raster, rasterFile: raster ? file : undefined, effect, cutoff, options,
          x: (bedValid ? width : 200) * (.5 + .18 * Math.sin(index * 2)),
          y: (bedValid ? height : 200) * (.5 + .18 * Math.sin(index * 3)),
          scale: bedValid ? Math.min(1, Math.min(width, height) / 120) : 1, angle: 0 });
      } catch (error) {
        errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Could not load image.'}`);
      }
    }
    if (loaded.length) {
      setArt(previous => [...previous.filter(item => item.id !== example.id), ...loaded]);
      setSelected(loaded[loaded.length - 1].id);
      setHandleMode('Resize');
      setPanel('Artwork');
    }
    setImportErrors(errors);
    setImporting(false);
  }

  async function convertBitmap(item: Artwork) {
    if (!item.rasterFile || tracing) return;
    setTracing(item.id);
    setTraceError(undefined);
    try {
      const raster = await importRaster(item.rasterFile, 360);
      const paths = traceBitmap(raster, item.traceCutoff ?? 150);
      setArt(previous => previous.map(current => current.id === item.id ? { ...current, paths, traced: true } : current));
    } catch (error) {
      setTraceError({ id: item.id, message: error instanceof Error ? error.message : 'Could not trace this image.' });
    } finally {
      setTracing(undefined);
    }
  }

  function pointer(event: PointerEvent): Point | undefined {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [p.x, height - p.y];
  }

  function begin(event: PointerEvent<SVGSVGElement>) {
    if (!previewValid || drag.current || pan.current) return;
    if (event.button === 1) {
      event.preventDefault();
      const inverse = event.currentTarget.getScreenCTM()?.inverse();
      if (!inverse || view.zoom === 1) return;
      const start = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
      pan.current = { id: event.pointerId, inverse, start, view };
      setPanning(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button !== 0) return;
    const point = pointer(event);
    if (!point) return;
    if (picking) {
      if (point[0] < 0 || point[0] > width || point[1] < 0 || point[1] > height) return;
      setPicked(point); setPicking(false);
      return;
    }
    const target = event.target as Element;
    const id = target.closest('[data-art]')?.getAttribute('data-art');
    const item = art.find(candidate => candidate.id === id);
    if (!item) { setSelected(''); return; }
    const wasSelected = item.id === selected;
    const handle = wasSelected && !!target.closest('[data-handle]');
    if (handle && handleMode === 'Rotate') setRotating(true);
    if (!wasSelected) setHandleMode('Resize');
    setSelected(item.id);
    drag.current = { id: event.pointerId, item, start: point, screen: [event.clientX, event.clientY], mode: handle ? handleMode : 'Move', toggle: wasSelected && !handle, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const camera = pan.current;
    if (camera?.id === event.pointerId) {
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(camera.inverse);
      const { zoom, x, y } = camera.view;
      const limit = 1 - 1 / zoom;
      setView({
        zoom,
        x: Math.max(0, Math.min(limit, x - (point.x - camera.start.x) / width)),
        y: Math.max(0, Math.min(limit, y - (point.y - camera.start.y) / height)),
      });
      return;
    }
    const active = drag.current;
    const point = pointer(event);
    if (!active || active.id !== event.pointerId || !point || !previewValid) return;
    if (!active.moved && Math.hypot(event.clientX - active.screen[0], event.clientY - active.screen[1]) < 3) return;
    active.moved = true;
    const { item, start: origin, mode } = active;
    const cx = item.x, cy = item.y;
    const before = [origin[0] - cx, origin[1] - cy] as const;
    const after = [point[0] - cx, point[1] - cy] as const;
    let change: Partial<Artwork>;
    if (mode === 'Move') change = { x: item.x + point[0] - origin[0], y: item.y + point[1] - origin[1] };
    else if (Math.hypot(...before) < .001) return;
    else if (mode === 'Resize') {
      const ratio = Math.hypot(...after) / Math.hypot(...before);
      if (item.text !== undefined && item.wrap && !item.handwriting) {
        change = { textWidth: Math.max(.1, (item.textWidth ?? 80) * ratio), textHeight: Math.max(.1, (item.textHeight ?? 35) * ratio) };
      } else {
        change = { scale: Math.max(.02, Math.min(100, item.scale * ratio)) };
      }
    }
    else change = { angle: dragRotation(item.angle, before, after, event.ctrlKey) };
    setArt(previous => previous.map(entry => entry.id === item.id ? { ...entry, ...change } : entry));
  }

  function clearDrag(pointerId: number) {
    if (drag.current?.id === pointerId) {
      if (drag.current.mode === 'Rotate') setRotating(false);
      drag.current = null;
    }
    if (pan.current?.id === pointerId) {
      pan.current = null;
      setPanning(false);
    }
  }

  function endDrag(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    if (active?.id === event.pointerId && active.toggle && !active.moved && Math.hypot(event.clientX - active.screen[0], event.clientY - active.screen[1]) < 3) {
      setHandleMode(mode => mode === 'Resize' ? 'Rotate' : 'Resize');
    }
    clearDrag(event.pointerId);
  }

  function updateSelected(change: Partial<Artwork>) {
    setArt(previous => previous.map(item => item.id === selected ? { ...item, ...change } : item));
  }

  const removeSelected = useCallback(() => {
    if (!selected) return;
    const remaining = art.filter(item => item.id !== selected);
    setArt(remaining);
    setSelected(remaining[0]?.id ?? '');
    setHandleMode('Resize');
  }, [art, selected]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!selected || event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
          (event.key !== 'Delete' && event.key !== 'Backspace')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      event.preventDefault();
      removeSelected();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [removeSelected, selected]);

  const active = art.find(item => item.id === selected);
  const activeHandwriting = !!active?.handwriting;
  const activeDrawing = drawings.find(({ item }) => item.id === selected);

  function applyEffect(effect: Effect, cutoff: number, options = active?.options ?? effectOptions()) {
    if (!active?.raster) return;
    setEffectDefaults({ effect, cutoff, options });
    updateSelected({ effect, cutoff, options, paths: rasterPaths(active.raster, effect, cutoff, options) });
  }

  function updateOption(key: keyof EffectOptions, value: number) {
    if (active?.effect && Number.isFinite(value)) {
      applyEffect(active.effect, active.cutoff ?? 150, effectOptions({ ...active.options, [key]: value }));
    }
  }

  function effectSlider(key: keyof EffectOptions, label: string, step = 1) {
    const [fallback, min, max] = effectLimits[key];
    const value = active?.options?.[key] ?? fallback;
    return <label>{label}: {value}<input type="range" min={min} max={max} step={step} value={value}
      onChange={event => updateOption(key, event.currentTarget.valueAsNumber)} /></label>;
  }

  function field(key: keyof Settings, label: string, units = 1) {
    const stored = settings[key];
    const display = units === 1 ? stored : Number((stored / units).toPrecision(12));
    return <label>{label}<input type="number" step="any" value={Number.isFinite(display) ? display : ''}
      onChange={event => {
        setSettings({ ...settings, [key]: event.currentTarget.valueAsNumber * units });
      }} /></label>;
  }

  function download() {
    if (!request.job || seconds === undefined || exporting) return;
    const job = [...request.job] as PlotJob;
    job[9] = true;
    setExporting(true);
    setExportError(undefined);
    cancelExport.current = startPlotJob(job, result => {
      setExporting(false);
      if ('error' in result) setExportError(result.error);
      else downloadFile(result.gcode, 'text/plain', 'plotzilla.gcode');
    });
  }

  return <>
    <header><div className="brand"><img src={new URL('../logo/plotzilla-64.png', import.meta.url).href} alt="" width={40} height={40} /> Plotzilla</div></header>
    <main>
      <section className="workspace" aria-labelledby="workspace-title">
        <h1 id="workspace-title" className="eyebrow">WORKSPACE</h1>
        {importErrors.length > 0 && <ul className="hint" role="status">{importErrors.map((error, i) => <li key={i}>{error}</li>)}</ul>}
        <div className="toolbar" aria-label="Artwork controls">
          <label className="import">{importing ? 'Importing…' : 'Import'}<input type="file" multiple accept="image/png,image/jpeg,image/webp,image/bmp,image/gif,image/avif,image/svg+xml,.svg" disabled={importing} onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length) void loadImages(files);
          }} /></label>
          <button type="button" className="secondary" onClick={addText}>Add text</button>

          <button type="button" className="secondary" disabled={!active} onClick={removeSelected} aria-keyshortcuts="Delete Backspace">Remove</button>

        </div>
        {picking && <p className="hint">Click a point on the machine bed.</p>}
        <div className="stage offsets">
          {previewValid ? <svg ref={svg} className={panning ? 'panning' : picking ? 'picking' : rotating ? 'rotating' : undefined} viewBox={`${view.x * width} ${view.y * height} ${width / view.zoom} ${height / view.zoom}`} role="img" aria-label="Plotter bed, artwork, combined plot area and start point" onPointerDown={begin} onPointerMove={move} onPointerUp={endDrag} onLostPointerCapture={event => clearDrag(event.pointerId)}>
            <defs><pattern id="unreachable-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="5" height="5" fill="var(--unreachable)" /><path d="M 0 0 V 5" stroke="var(--hatch)" strokeWidth="1" />
            </pattern></defs>
            <rect className="bed" width={width} height={height} vectorEffect="non-scaling-stroke" />
            <path d={`M 0 0 H ${width} V ${height} H 0 Z ${reachableCutout}`} fill="url(#unreachable-hatch)" fillRule="evenodd" pointerEvents="none" />
            <g transform={`translate(0 ${height})`}>
              {[...drawings.filter(drawing => drawing.item.id !== selected), ...drawings.filter(drawing => drawing.item.id === selected)].map(({ item, batches, frame, overflow, penWidth }) => {
                if (!frame) return null;
                const selectedArt = item.id === selected;
                const size = Math.min(width, height) * .009 / view.zoom;
                return <g key={item.id} data-art={item.id} className={selectedArt ? 'selected-art' : undefined}>
                  <polygon className={overflow ? 'art-hit overflow' : 'art-hit'} points={frame.map(([x, y]) => `${x},${-y}`).join(' ')} vectorEffect="non-scaling-stroke" />
                  <g className="plot-strokes" transform={`translate(${item.x} ${-item.y}) rotate(${-item.angle * 180 / Math.PI})`}>
                    {batches.map((d, i) => <path key={i} d={d} vectorEffect={penWidth ? undefined : 'non-scaling-stroke'} style={penWidth ? { strokeWidth: penWidth, strokeLinecap: 'round', strokeLinejoin: 'round' } : undefined} />)}
                  </g>
                  {selectedArt && !picking && frame.map(([x, y], i) => handleMode === 'Resize'
                    ? <rect key={i} data-handle="resize" x={x - size} y={-y - size} width={2 * size} height={2 * size} vectorEffect="non-scaling-stroke" />
                    : <circle key={i} data-handle="rotate" cx={x} cy={-y} r={size} vectorEffect="non-scaling-stroke" />)}
                </g>;
              })}
              {allPaths.length > 0 && <rect className="plot-area" x={box.left} y={-box.top} width={box.right - box.left} height={box.top - box.bottom} vectorEffect="non-scaling-stroke" />}
              {start && <circle className="start-point" cx={start[0]} cy={-start[1]} r={Math.min(width, height) * .009 / view.zoom} vectorEffect="non-scaling-stroke" />}
            </g>
          </svg> : <p role="status">Enter valid bed dimensions and pen offsets.</p>}
        </div>
        <footer><span>Origin: lower left</span><span>{Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? `${width} × ${height} mm` : 'Invalid bed size'}</span><span>Hatched: out of pen reach</span><span title="Based on commanded speeds. Excludes acceleration, initial travel, homing, custom G-code and manual pauses.">{fillPending ? 'Calculating fill…' : seconds !== undefined ? `Estimated plot time: ${formatDuration(seconds)} · ${allPaths.length.toLocaleString()} strokes` : request.job && !plotError ? 'Estimating plot time…' : 'Estimated plot time: —'}</span></footer>
      </section>
      <aside aria-labelledby="settings-title">
        <h2 id="settings-title" className="eyebrow">SETTINGS</h2>
        <fieldset className="setup-nav"><legend className="sr-only">Setup section</legend>{panels.map(name => <label key={name}>
          <input type="radio" name="setup-section" checked={panel === name} onChange={() => setPanel(name)} /> <span>{name}</span>
        </label>)}</fieldset>
        <div className="setup-body">
        <section hidden={panel !== 'Machine'}>
        <h3>Machine settings</h3>
        <label>Plotter profile<select value={preset} disabled={custom} onChange={event => { setPreset(event.target.value as Preset); }}>
          {Object.keys(presets).map(name => <option key={name}>{name}</option>)}
        </select></label>
        <label className="check"><input type="checkbox" checked={custom} onChange={event => {
          if (event.target.checked) setSettings({ ...settings, width, height });
          setCustom(event.target.checked);
        }} /> Custom bed dimensions</label>
        {custom && <div className="fields">{field('width', 'Width (mm)')}{field('height', 'Height (mm)')}</div>}
        <div className="fields offsets">{field('offsetX', 'Pen offset X (mm)')}{field('offsetY', 'Pen offset Y (mm)')}</div>
        <p className="hint">Hotend to pen: right is +X, down in the preview is −Y.</p>
        <h3>Pen and movement</h3><div className="fields">{field('up', 'Pen-up Z (mm)')}{field('down', 'Pen-down Z (mm)')}{field('drawFeed', 'Draw (mm/s)', 60)}{field('travelFeed', 'Travel (mm/s)', 60)}{field('zFeed', 'Z speed (mm/s)', 60)}</div>
                <label className="check"><input type="checkbox" checked={dynamicPen} onChange={event => {
                  setDynamicPen(event.target.checked);
                }} /> Dynamic pen</label>
                {dynamicPen && <>
                  <label className="check"><input type="checkbox" checked={endpointDwells} onChange={event => {
                    setEndpointDwells(event.target.checked);
                  }} /> Endpoint dwells</label>
                  {endpointDwells && <div className="fields">{([
                    ['Min dwell (ms)', dwellMin, setDwellMin], ['Max dwell (ms)', dwellMax, setDwellMax],
                  ] as const).map(([label, value, setValue]) => <label key={label}>{label}<input type="number" min={1} max={10000} step={1} value={Number.isFinite(value) ? value : ''} onChange={event => {
                    setValue(event.currentTarget.valueAsNumber);
                  }} /></label>)}</div>}
                  <p className="hint">Dynamic pen eases into and out of each stroke. When enabled, dwell time varies within the range after every stroke. Set both values equal for a fixed pause.</p>
                </>}
        </section>
        <section hidden={panel !== 'Artwork'}>
        {active?.text !== undefined && <>
          <h3>{activeHandwriting ? 'Handwriting' : 'Drafting text'}</h3>
          <label>Text<textarea rows={3} maxLength={500} value={active.text} disabled={converting === active.id} spellCheck={false} onChange={event => {
            const text = event.currentTarget.value;
            setHandwritingError(undefined);
            updateSelected({ text, handwriting: undefined, handwritingText: undefined, name: text.trim().split(/\r?\n/, 1)[0].slice(0, 40) || 'Text' });
          }} /></label>
          {!activeHandwriting && unsupportedText.test(active.text) && <p className="hint" role="status">This font supports basic Latin letters, numbers, and ASCII punctuation. Unsupported characters are plotted as ?.</p>}
          <div className="fields offsets">
            <label>Alignment<select value={active.alignment ?? 'Left'} onChange={event => {
              const alignment = event.target.value as Alignment;
              updateSelected({ alignment });
            }}>{alignments.map(alignment => <option key={alignment}>{alignment}</option>)}</select></label>
            <label>Handwriting style<select value={active.handwritingStyle ?? 9} disabled={converting === active.id} onChange={event => {
              setHandwritingError(undefined);
              updateSelected({ handwritingStyle: Number(event.target.value) });
            }}>{handwritingStyles.map(style => <option key={style} value={style}>Style {style}</option>)}</select></label>
          </div>
          <label className="check"><input type="checkbox" checked={!!active.wrap} disabled={activeHandwriting} onChange={event => updateSelected({ wrap: event.target.checked })} /> Wrap words</label>
          {active.wrap && !activeHandwriting && <div className="fields">{([
            ['textWidth', 'Box width (mm)', 80], ['textHeight', 'Box height (mm)', 35],
          ] as const).map(([key, label, fallback]) => <label key={key}>{label}<input type="number" min="0.1" step="any" value={active[key] ?? fallback} onChange={event => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isFinite(value) && value >= .1) updateSelected({ [key]: value });
          }} /></label>)}</div>}
          {activeHandwriting && activeDrawing && <div className="fields">{([
            ['Handwriting width (mm)', activeDrawing.w], ['Handwriting height (mm)', activeDrawing.h],
          ] as const).map(([label, size]) => <label key={label}>{label}<input type="number" min="0.1" step="any" disabled={size <= 0} value={Number(size.toFixed(3))} onChange={event => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isFinite(value) && value >= .1 && size > 0) updateSelected({ scale: active.scale * value / size });
          }} /></label>)}</div>}
          <div className="tools offsets">
            <button type="button" className="secondary" disabled={!!converting || !active.text.trim()} onClick={() => void convertText(active)}>{converting === active.id ? (installingHandwriting ? 'Installing handwriting…' : 'Converting…') : 'Convert to handwriting'}</button>
            {active.handwriting && <button type="button" className="secondary" disabled={converting === active.id} onClick={() => updateSelected({ handwriting: undefined, handwritingText: undefined })}>Use drafting font</button>}
          </div>
          {installingHandwriting && converting === active.id && <p className="hint" role="status">First-time setup can take several minutes. Progress is shown in the Plotzilla terminal.</p>}
          {handwritingError?.id === active.id && <>
            <p className="hint" role="status">{handwritingError.message}</p>
            {handwritingError.offerInstall && <button type="button" className="secondary" disabled={!!converting} onClick={() => void convertText(active, true)}>Install handwriting</button>}
          </>}
        </>}
        {active?.rasterFile && <section aria-labelledby="trace-title">
          <h3 id="trace-title">Trace bitmap</h3>
          <label>Brightness threshold: {active.traceCutoff ?? 150}<input type="range" min={1} max={254} value={active.traceCutoff ?? 150} disabled={tracing === active.id} onChange={event => updateSelected({ traceCutoff: event.currentTarget.valueAsNumber })} /></label>
          <label className="check"><input type="checkbox" checked={!!active.traceFill} onChange={event => updateSelected({ traceFill: event.target.checked })} /> Fill closed outlines</label>
          {active.traceFill && <label>Pen tip width (mm)<input type="number" min="0.1" max="10" step="any" value={Number.isFinite(active.penWidth ?? defaultPenWidth) ? active.penWidth ?? defaultPenWidth : ''} onChange={event => updateSelected({ penWidth: event.currentTarget.valueAsNumber })} /></label>}
          {activeDrawing?.fillError && <p className="hint" role="status">{activeDrawing.fillError}</p>}
          <div className="tools offsets">
            <button type="button" className="secondary" disabled={!!tracing} onClick={() => void convertBitmap(active)}>{tracing === active.id ? 'Tracing…' : active.traced ? 'Retrace SVG' : 'Convert to SVG'}</button>
            {active.traced && <>
              <button type="button" className="secondary" disabled={!!activeDrawing?.fillError || !!activeDrawing?.fillPending} onClick={() => {
                if (activeDrawing) downloadFile(pathsToSvg(activeDrawing.source, activeDrawing.penWidth), 'image/svg+xml', `${active.name.replace(/\.[^.]+$/, '')}-trace.svg`);
              }}>Download SVG</button>
              <button type="button" className="secondary" disabled={tracing === active.id} onClick={() => {
                if (active.raster) updateSelected({ traced: false, paths: rasterPaths(active.raster, active.effect ?? 'Threshold', active.cutoff, active.options) });
              }}>Restore bitmap</button>
            </>}
          </div>
          <p className="hint">{active.traceFill ? 'Fill skips areas already covered by the outlines and spaces the remaining strokes one pen tip width apart.' : 'Traces the edges of dark regions as outlines, not centerlines.'}</p>
          {traceError?.id === active.id && <p className="hint" role="status">{traceError.message}</p>}
        </section>}
        {active?.raster && !active.traced && <section aria-labelledby="effects-title">
          <h3 id="effects-title">Image effects</h3>
          <label>Effect<select value={active.effect} onChange={event => applyEffect(event.target.value as Effect, active.cutoff ?? 150)}>
            {effects.map(effect => <option key={effect}>{effect}</option>)}
          </select></label>
          {active.effect !== 'Cross hatch' && <label className="offsets">{active.effect?.includes('dither') ? 'Dither darkness' : 'Brightness cutoff'} ({active.cutoff})
            <input type="range" min={1} max={254} value={active.cutoff} onChange={event => applyEffect(active.effect!, event.currentTarget.valueAsNumber)} />
          </label>}
          {active.effect?.includes('dither') && <div className="offsets">{effectSlider('mark', 'Mark length (%)')}</div>}
          {active.effect === 'Cross hatch' && <>
            <div className="fields offsets">
              {effectSlider('angle', 'Line angle (°)')}
              {effectSlider('spacing', 'Line spacing (mm)', .1)}
              {effectSlider('hatchCutoff', 'Brightness cutoff')}
              {effectSlider('dash', 'Dash length (mm)', .25)}
              {!!active.options?.dash && effectSlider('gap', 'Dash gap (mm)', .25)}
            </div>
            <label className="check"><input type="checkbox" checked={(active.options?.cross ?? 1) >= .5} onChange={event => updateOption('cross', Number(event.currentTarget.checked))} /> Criss-cross layer</label>
            {(active.options?.cross ?? 1) >= .5 && <div className="fields">
              {effectSlider('crossAngle', 'Cross angle (°)')}
              {effectSlider('crossCutoff', 'Cross brightness cutoff')}
            </div>}
            <p className="hint">Cross angle is relative to the first layer. Dash length 0 makes continuous lines. Distances are at 100% artwork scale; line thickness depends on the pen.</p>
          </>}
          {active.paths.length === 0 && <p className="hint" role="status">No strokes for this image. Try a different effect or cutoff.</p>}
        </section>}
        <h3>Placement</h3>
        {active && <div className="fields">{([
          ['x', 'Center X (mm)', 1], ['y', 'Center Y (mm)', 1], ['scale', active.text === undefined ? 'Scale (%)' : 'Font size (mm)', active.text === undefined ? 100 : defaultFontSize], ['angle', 'Rotation (°)', 180 / Math.PI],
        ] as const).map(([key, label, factor]) => <label key={key}>{label}<input type="number" step="any" disabled={key === 'scale' && activeHandwriting} value={Number.isFinite(active[key]) ? Number((active[key] * factor).toFixed(3)) : ''}
          onChange={event => {
            const value = event.currentTarget.valueAsNumber / factor;
            if (Number.isFinite(value) && (key !== 'scale' || value > 0)) updateSelected({ [key]: value });
          }} /></label>)}</div>}
        {!active && <p className="hint">Select or import artwork to adjust its placement.</p>}
        </section>
        <section hidden={panel !== 'Job start'}>
        <h3>Job start</h3>
        <label>Starting point<select value={anchor} onChange={event => {
          const choice = event.target.value as Anchor;
          setAnchor(choice); setPicking(choice === 'Pick on preview');
        }}>{anchors.map(choice => <option key={choice}>{choice}</option>)}</select></label>
        {anchor === 'Pick on preview' && <>
          <button type="button" className="secondary offsets" onClick={() => setPicking(!picking)}>{picking ? 'Cancel picking' : 'Pick another point'}</button>
          <div className="fields offsets">{([0, 1] as const).map(axis => <label key={axis}>Start {axis === 0 ? 'X' : 'Y'} (mm)<input type="number" step="any" value={Number.isFinite(picked?.[axis]) ? Number(picked![axis].toFixed(3)) : ''} onChange={event => {
            const value = event.currentTarget.valueAsNumber;
            setPicked(axis === 0 ? [value, picked?.[1] ?? 0] : [picked?.[0] ?? 0, value]);
          }} /></label>)}</div>
        </>}
        <label className="check"><input type="checkbox" checked={pause} onChange={event => { setPause(event.target.checked); }} /> Pause before start</label>
        {pause && <p className="hint">Uses M0. Verify that your firmware supports pausing and resuming with this command.</p>}
        </section>
        <section hidden={panel !== 'G-code'}>
        <h3>Custom G-code</h3>
        {(['start', 'end'] as const).map(key => <label key={key} className="offsets">Custom {key} G-code<textarea rows={key === 'start' ? 5 : 3} spellCheck={false} value={snippets[key]} onChange={event => {
          setSnippets({ ...snippets, [key]: event.target.value });
        }} /></label>)}
        <p className="hint">The default start lifts Z by 20 mm, then homes all axes. Confirm your firmware allows Z movement before homing and that there is clearance for both moves with the pen mounted. Edit the start code if not. Custom code is emitted as entered and is not checked for safe moves.</p>
        </section>
        </div>
        <div className="export-panel">
        {(plotError || exportError) && <p className="hint" role="status">{plotError ?? exportError}</p>}
        <button disabled={seconds === undefined || exporting} onClick={download}>{exporting ? 'Generating G-code…' : 'Download G-code'} <span aria-hidden="true">↓</span></button>
        </div>
      </aside>
    </main>
  </>;
}

function startPoint(anchor: Anchor, box: ReturnType<typeof bounds>, first: Point, picked?: Point): Point | undefined {
  const { left, right, bottom, top } = box;
  switch (anchor) {
    case 'Bottom left': return [left, bottom];
    case 'Bottom right': return [right, bottom];
    case 'Top left': return [left, top];
    case 'Top right': return [right, top];
    case 'Center': return [(left + right) / 2, (bottom + top) / 2];
    case 'Pick on preview': return picked?.every(Number.isFinite) ? picked : undefined;
    case 'First stroke': return first;
  }
}


createRoot(document.getElementById('root')!).render(<App />);
