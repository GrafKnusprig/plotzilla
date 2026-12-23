import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { version } from '../package.json';
import { bounds, clipPaths, dragRotation, drawShape, gcodeFlavors, nextIncrement, presets, previewBatches, reachableArea, resizeCrop, sample, transform, type CropRect, type GcodeFlavor, type Paths, type Point, type Settings } from './plot.ts';
import { defaultPenWidth, ditherAlgorithms, effectLimits, effectOptions, effects, hatchLayers, importBitmapRasters, importRaster, maxPenWidth, minPenWidth, rasterPaths, resetHatchAngles, resetHatchCutoffs, validPenWidth, type DitherAlgorithm, type Effect, type EffectOptions, type Raster } from './raster.ts';
import { alignments, defaultFontSize, fitTextBox, textPaths, unsupportedText, wrapText, type Alignment } from './text.ts';
import { generateHandwriting, handwritingPaths, handwritingStyles, HandwritingUnavailable, installHandwriting } from './handwriting.ts';
import { importSvg } from './svg.ts';
import { dxfUnits, importDxf, type DxfUnit } from './dxf.ts';
import { pathsToSvg, traceModes, type TraceMode, type TraceOptions } from './trace.ts';
import { smoothPaths } from './smooth.ts';
import { finite, makeProject, readProject, record, validPaths } from './project.ts';
import { sameFill, useFill } from './useFill.ts';
import { startPlotJob, type PlotJob, type PlotResult } from './plotJob.ts';
import { initialStlView, StlViewer, type StlView } from './StlViewer.tsx';
import { useStlProjection } from './useStlProjection.ts';
import { defaultLineArt, lineArtControls, lineArtKeys, type LineArt } from './stlLineArt.ts';
import { defaultCrossHatch, maxHatchIntensity, type CrossHatch } from './stlCrossHatch.ts';
import { defaultStlDither, type StlDither } from './stlDither.ts';
import './style.css';

type Preset = keyof typeof presets;
const initial: Settings = {
  width: 200, height: 200, x: 0, y: 0, offsetX: 0, offsetY: 0,
  up: NaN, down: NaN, drawFeed: 600, travelFeed: 1800, zFeed: 300,
};

const stlShaders = { 'line-art': 'Line art', 'grease-pencil': 'Grease pencil', 'cross-hatch': 'Cross hatch', dither: 'Dither' } as const;
type StlShader = keyof typeof stlShaders;

type Artwork = { id: string; name: string; paths: Paths; text?: string; alignment?: Alignment; wrap?: boolean; textWidth?: number; textHeight?: number; handwritingStyle?: number; handwriting?: Paths[]; handwritingText?: string; raster?: Raster; thresholdRaster?: Raster; nativeRaster?: Raster; traceOptions?: TraceOptions; smoothing?: number; rasterFile?: File; originalFile?: File; dxfUnit?: DxfUnit; importedSvg?: boolean; is3d?: boolean; stlView?: StlView; stlSimplify?: number; stlShader?: StlShader; stlCrossHatch?: CrossHatch; stlLineArt?: LineArt; stlDither?: StlDither; traceRaster?: Raster; traced?: boolean; traceCutoff?: number; traceMode?: TraceMode; traceFill?: boolean; traceFillZigZag?: boolean; crop?: CropRect; effect?: Effect; effectAlgorithm?: DitherAlgorithm; cutoff?: number; options?: EffectOptions; x: number; y: number; scale: number; angle: number };
const isSvgArtwork = (item: Artwork) => !!(item.importedSvg || item.traced);
// Threshold paths depend on the machine width and the current artwork scale.
const bitmapPaths = (raster: Raster, effect: Effect, cutoff?: number, options?: EffectOptions): Paths =>
  effect === 'outline' ? rasterPaths(raster, effect, cutoff, options) : [];
const maxStlSimplify = 5;
const rosettePaths = transform(sample, -50, -50, 1, 0);
const anchors = ['First stroke', 'Bottom left', 'Bottom right', 'Top left', 'Top right', 'Center', 'Pick on preview'] as const;
type Anchor = typeof anchors[number];
type HandleMode = 'Resize' | 'Rotate';
type ShapeTool = 'Line' | 'Rectangle';
const alignmentTools = [
  ['Center on bed', 'M12 2v20M2 12h20M8 8h8v8H8z'],
  ['Align horizontally to bed', 'M3 12h18M5 8h5v8H5zM14 6h5v12h-5z'],
  ['Align vertically to bed', 'M12 3v18M8 5h8v5H8zM6 14h12v5H6z'],
  ['Align horizontally to selection', 'M3 12h18M5 9h5v6H5zM14 8h5v8h-5z'],
  ['Align vertically to selection', 'M12 3v18M9 5h6v5H9zM8 14h8v5H8z'],
] as const;
const panels = ['Machine', 'Artwork'] as const;
const newBitmapDefaults = () => ({ effect: 'line-art' as Effect, effectAlgorithm: 'bayer' as DitherAlgorithm, cutoff: 150, options: effectOptions() });
const storageKey = 'plotzilla.setup.v1';
const wholeBed = { zoom: 1, x: 0, y: 0 };

function downloadFile(contents: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadSetup(projectSetup?: Record<string, unknown>) {
  const defaults = {
    preset: 'Custom' as Preset, flavor: 'Marlin' as GcodeFlavor, settings: { ...initial }, lineThickness: defaultPenWidth,
    anchor: 'First stroke' as Anchor, picked: undefined as Point | undefined, pause: false, dynamicPen: false, liftWhileTraveling: false, lowerWhileTraveling: false, optimizeTravel: false, endpointDwells: false, dwellMin: 100, dwellMax: 100,
    snippets: { start: gcodeFlavors.Marlin.start as string, end: '' },
  };
  try {
    const saved = projectSetup ?? JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!saved) return defaults;
    if (saved.custom !== true && Object.hasOwn(presets, saved.preset)) defaults.preset = saved.preset;
    if (Object.hasOwn(gcodeFlavors, saved.flavor)) defaults.flavor = saved.flavor;
    defaults.snippets.start = gcodeFlavors[defaults.flavor].start;
    if (anchors.includes(saved.anchor)) defaults.anchor = saved.anchor;


    if (validPenWidth(saved.lineThickness)) defaults.lineThickness = saved.lineThickness;
    defaults.pause = saved.pause === true;
    defaults.dynamicPen = saved.dynamicPen === true;
    defaults.liftWhileTraveling = saved.liftWhileTraveling === true;
    defaults.lowerWhileTraveling = saved.lowerWhileTraveling === true;
    defaults.optimizeTravel = saved.optimizeTravel === true;
    defaults.endpointDwells = saved.endpointDwells === true;
    for (const key of ['dwellMin', 'dwellMax'] as const) {
      const value = saved[key] ?? saved.dwellMs;
      if (Number.isInteger(value) && value >= 1 && value <= 10000) defaults[key] = value;
    }
    for (const key of Object.keys(initial) as (keyof Settings)[]) {
      if ((key === 'width' || key === 'height') && saved.preset === 'Universal G-Code' && saved.custom !== true) continue;
      const value = saved.settings?.[key];
      if (value === null || (Number.isFinite(value) && (!key.endsWith('Feed') || value >= 0))) defaults.settings[key] = value ?? NaN;
    }
    if (Array.isArray(saved.picked) && saved.picked.length === 2 && saved.picked.every(Number.isFinite)) defaults.picked = saved.picked;
    for (const key of ['start', 'end'] as const) {
      if (typeof saved.snippets?.[key] === 'string') defaults.snippets[key] = saved.snippets[key];
    }
  } catch { /* Storage is optional. */ }
  return defaults;
}

async function restoreArtwork(value: unknown, original?: File): Promise<Artwork> {
  if (!record(value) || typeof value.name !== 'string' || !validPaths(value.paths) || !finite(value.x) || !finite(value.y) ||
      !finite(value.angle) || !finite(value.scale) || value.scale <= 0 || (value.text !== undefined && typeof value.text !== 'string') ||
      (value.handwritingText !== undefined && typeof value.handwritingText !== 'string') ||
      (value.handwriting !== undefined && (!Array.isArray(value.handwriting) || !value.handwriting.every(validPaths))) ||
      (value.crop !== undefined && (!record(value.crop) || !['left', 'right', 'top', 'bottom'].every(key => finite((value.crop as Record<string, unknown>)[key]))))) {
    throw new Error('Project contains invalid artwork data.');
  }
  for (const key of ['textWidth', 'textHeight', 'handwritingStyle', 'smoothing', 'traceCutoff', 'cutoff']) {
    if (value[key] !== undefined && !finite(value[key])) throw new Error('Project contains invalid artwork settings.');
  }
  if ((value.traceOptions !== undefined && (!record(value.traceOptions) || !Object.values(value.traceOptions).every(finite))) ||
      (value.options !== undefined && !record(value.options)) ||
      (value.is3d !== undefined && typeof value.is3d !== 'boolean') ||
      (value.stlShader !== undefined && !(typeof value.stlShader === 'string' && Object.hasOwn(stlShaders, value.stlShader))) ||
      (value.stlDither !== undefined && (!record(value.stlDither) || typeof value.stlDither.algorithm !== 'string' || !Object.hasOwn(ditherAlgorithms, value.stlDither.algorithm) ||
        !finite(value.stlDither.cutoff) || value.stlDither.cutoff < 1 || value.stlDither.cutoff > 254 ||
        !finite(value.stlDither.intensity) || value.stlDither.intensity < 0 || value.stlDither.intensity > maxHatchIntensity ||
        typeof value.stlDither.silhouette !== 'boolean')) ||
      (value.stlCrossHatch !== undefined && (!record(value.stlCrossHatch) || !record(value.stlCrossHatch.hatch) ||
        !finite(value.stlCrossHatch.intensity) || value.stlCrossHatch.intensity < 0 || value.stlCrossHatch.intensity > maxHatchIntensity ||
        typeof value.stlCrossHatch.background !== 'boolean' || typeof value.stlCrossHatch.silhouette !== 'boolean')) ||
      (value.stlLineArt !== undefined && (!record(value.stlLineArt) ||
        (value.stlLineArt.background !== undefined && typeof value.stlLineArt.background !== 'boolean') ||
        (value.stlLineArt.silhouette !== undefined && typeof value.stlLineArt.silhouette !== 'boolean') || !lineArtKeys.every(key => {
        const setting = (value.stlLineArt as Record<string, unknown>)[key];
        const { min, max } = lineArtControls[key];
        return (key === 'strength' && setting === undefined) ||
          (finite(setting) && setting >= min && setting <= max && (key !== 'weight' || Number.isInteger(setting)));
      }))) ||
      (value.stlSimplify !== undefined && (!finite(value.stlSimplify) || value.stlSimplify < 0 || value.stlSimplify > maxStlSimplify)) ||
      (value.stlView !== undefined && (!record(value.stlView) || !['yaw', 'pitch', 'zoom', 'x', 'y'].every(key => finite((value.stlView as Record<string, unknown>)[key])) || (value.stlView.zoom as number) < .5 || (value.stlView.zoom as number) > 3)) ||
      (value.effect !== undefined && !(typeof value.effect === 'string' && Object.hasOwn(effects, value.effect))) ||
      (value.effectAlgorithm !== undefined && !(typeof value.effectAlgorithm === 'string' && Object.hasOwn(ditherAlgorithms, value.effectAlgorithm))) ||
      (value.traceMode !== undefined && !(typeof value.traceMode === 'string' && Object.hasOwn(traceModes, value.traceMode))) ||
      (value.alignment !== undefined && !alignments.includes(value.alignment as Alignment)) ||
            (value.dxfUnit !== undefined && (typeof value.dxfUnit !== 'string' || !Object.hasOwn(dxfUnits, value.dxfUnit)))) {
    throw new Error('Project contains incompatible artwork settings.');
  }
  const item = { ...value, id: crypto.randomUUID(), originalFile: original, rasterFile: undefined, raster: undefined, thresholdRaster: undefined, nativeRaster: undefined, traceRaster: undefined } as Artwork;
  if (item.options) item.options = effectOptions(item.options);
  if (item.stlCrossHatch) item.stlCrossHatch = { ...item.stlCrossHatch, hatch: effectOptions(item.stlCrossHatch.hatch) };
  if (item.stlDither) {
    const { density, mark } = effectOptions(item.stlDither);
    item.stlDither = { ...item.stlDither, density, mark };
  }
  if (item.stlLineArt) item.stlLineArt = { ...defaultLineArt, ...item.stlLineArt };
  if (item.is3d && !original) throw new Error('Project is missing the STL file for a 3D artwork.');
  if (original && !item.importedSvg && !item.is3d) {
    const bitmaps = await importBitmapRasters(original);
    Object.assign(item, bitmaps, { rasterFile: original });
    if (value.nativeResolution === true) item.nativeRaster = await importRaster(original, 0);
    if (item.traced) item.traceRaster = item.nativeRaster ?? await importRaster(original, 360);
  } else if (item.traced) throw new Error('Project is missing the bitmap for a traced artwork.');
  return item;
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
  const [flavor, setFlavor] = useState(saved.flavor);
  const [settings, setSettings] = useState(saved.settings);
  const [thicknessInput, setThicknessInput] = useState(String(saved.lineThickness));
  const [lineThickness, setLineThickness] = useState(saved.lineThickness);
  const thicknessValid = validPenWidth(Number(thicknessInput));
  const [width, height] = preset === 'Custom' ? [settings.width, settings.height] : presets[preset];

  const [art, setArt] = useState<Artwork[]>([]);
  const hatchPresetApplied = useRef(new Set<string>());
  const [selected, setPrimary] = useState('');
  const [extraSelection, setExtraSelection] = useState<string[]>([]);
  const setSelected = useCallback((id: string) => { setPrimary(id); setExtraSelection([]); }, []);
  const selection = useMemo(() => new Set([selected, ...extraSelection].filter(Boolean)), [selected, extraSelection]);
  const [tool, setTool] = useState<ShapeTool>();
  const [draft, setDraft] = useState<readonly Point[]>([]);
  const [selectionBox, setSelectionBox] = useState<CropRect>();
  const marquee = useRef<{ id: number; start: Point; screen: Point } | null>(null);
  const sketch = useRef<{ id: number; start: Point; tool: ShapeTool } | null>(null);
  const [handleMode, setHandleMode] = useState<HandleMode>('Resize');
  const [anchor, setAnchor] = useState(saved.anchor);
  const [picked, setPicked] = useState(saved.picked);
  const [picking, setPicking] = useState(false);
  const [pause, setPause] = useState(saved.pause);
  const [dynamicPen, setDynamicPen] = useState(saved.dynamicPen);
  const [liftWhileTraveling, setLiftWhileTraveling] = useState(saved.liftWhileTraveling);
  const [lowerWhileTraveling, setLowerWhileTraveling] = useState(saved.lowerWhileTraveling);
  const [optimizeTravel, setOptimizeTravel] = useState(saved.optimizeTravel);
  const [endpointDwells, setEndpointDwells] = useState(saved.endpointDwells);
  const [dwellMin, setDwellMin] = useState(saved.dwellMin);
  const [dwellMax, setDwellMax] = useState(saved.dwellMax);
  const [snippets, setSnippets] = useState(saved.snippets);
  const [{ effect, effectAlgorithm, cutoff, options }, setEffectDefaults] = useState(newBitmapDefaults);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ preset, flavor, settings, lineThickness, anchor, picked, pause, dynamicPen, endpointDwells, dwellMin, dwellMax, snippets, liftWhileTraveling, lowerWhileTraveling, optimizeTravel }));
    } catch { /* The workspace still works without local storage. */ }
  }, [preset, flavor, settings, lineThickness, anchor, picked, pause, dynamicPen, endpointDwells, dwellMin, dwellMax, snippets, liftWhileTraveling, lowerWhileTraveling, optimizeTravel]);
  const [importing, setImporting] = useState(false);
  const [dropDepth, setDropDepth] = useState(0);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [project, setProject] = useState<{ setup: ReturnType<typeof loadSetup>; art: Artwork[] }>();
  const [exportMenu, setExportMenu] = useState(false);
  const [packingProject, setPackingProject] = useState(false);
  const projectDialog = useRef<HTMLDialogElement>(null);
  const aboutDialog = useRef<HTMLDialogElement>(null);
  const openAbout = () => aboutDialog.current?.showModal();
  useEffect(() => {
    if (project && !projectDialog.current?.open) projectDialog.current?.showModal();
  }, [project]);
  const [tracing, setTracing] = useState<string>();
  const queuedTraces = useRef(new Set<string>());
  const [traceError, setTraceError] = useState<{ id: string; message: string }>();
  const [converting, setConverting] = useState<string>();
  const [installingHandwriting, setInstallingHandwriting] = useState(false);
  const [handwritingError, setHandwritingError] = useState<{ id: string; message: string; offerInstall: boolean }>();
  const svg = useRef<SVGSVGElement>(null);
  const copied = useRef<{ item: Artwork; frame?: readonly Point[] }[]>([]);
  const mouse = useRef<Point | undefined>(undefined);
  useEffect(() => {
    const track = (event: globalThis.PointerEvent) => { mouse.current = [event.clientX, event.clientY]; };
    window.addEventListener('pointermove', track);
    return () => window.removeEventListener('pointermove', track);
  }, []);
  const [view, setView] = useState(wholeBed);
  const [panning, setPanning] = useState(false);
  const [rotating, setRotating] = useState(false);
  const pan = useRef<{ id: number; inverse: DOMMatrix; start: DOMPoint; view: typeof wholeBed } | null>(null);
  const drag = useRef<{ id: number; item: Artwork; start: Point; screen: Point; mode: HandleMode | 'Move'; toggle: boolean; moved: boolean; center?: Point; opposite?: Point; resizeSize: number; cropFrame?: { rect: CropRect; limits: CropRect; corner: number }; group: Artwork[] } | null>(null);
  const bedValid = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
  const previewValid = bedValid && Number.isFinite(settings.offsetX) && Number.isFinite(settings.offsetY);
  useEffect(() => {
    const element = svg.current;
    if (!previewValid || !element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      if (drag.current || pan.current || sketch.current || marquee.current) return;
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
  const stlJobs = useMemo(() => art.filter(item => item.is3d && item.originalFile).map(item => {
    const view = item.stlView ?? initialStlView;
    const lineArt = item.stlShader === 'line-art' ? item.stlLineArt ?? defaultLineArt : undefined;
    const crossHatch = item.stlShader === 'cross-hatch' ? item.stlCrossHatch ?? defaultCrossHatch : undefined;
    const dither = item.stlShader === 'dither' ? item.stlDither ?? defaultStlDither : undefined;
    const tolerance = lineArt || crossHatch || dither ? 0 : item.stlSimplify ?? 0;
    const penWidth = tolerance > 0 || (lineArt && lineArt.weight > 0) ? lineThickness / item.scale : 0;
    const scale = lineArt || crossHatch || dither ? item.scale : 1;
    return { id: item.id, file: item.originalFile!, view, tolerance, penWidth, lineArt, crossHatch, dither, scale, key: JSON.stringify([view, tolerance, penWidth, lineArt, crossHatch, dither, scale]) };
  }), [art, lineThickness]);
  const stl = useStlProjection(stlJobs);
  const stlPending = stlJobs.some(job => stl.results.get(job.id)?.key !== job.key);
  const stlError = stl.failure ?? stlJobs.map(job => {
    const result = stl.results.get(job.id);
    return result?.key === job.key && result.error ? `${art.find(item => item.id === job.id)?.name}: ${result.error}` : undefined;
  }).find(Boolean) ?? (art.some(item => item.is3d && !item.originalFile) ? 'A 3D artwork is missing its STL file.' : undefined);
  const fillJobs = useMemo(() => art.filter(item => !item.is3d && isSvgArtwork(item) && (item.importedSvg || (item.traceMode ?? 'outline') === 'outline') && item.traceFill && item.paths.length).map(item => ({
    id: item.id, paths: smoothPaths(item.paths, item.smoothing ?? 0), scale: item.scale, width: lineThickness, zigZag: !!item.traceFillZigZag,
  })), [art, lineThickness]);
  const fills = useFill(fillJobs);
  const drawings = useMemo(() => art.map(item => {
    const stlJob = item.is3d ? stlJobs.find(job => job.id === item.id) : undefined;
    const stlResult = stlJob && stl.results.get(item.id);
    const edges = stlResult?.key === stlJob?.key ? stlResult?.paths : undefined;
    let paths = item.is3d ? edges ?? [] : isSvgArtwork(item) ? smoothPaths(item.paths, item.smoothing ?? 0) : item.paths;
    let rasterError: string | undefined;
    if (item.raster && !item.traced && item.effect && item.effect !== 'outline') {
      const raster = item.nativeRaster ?? (item.effect === 'line-art' ? item.thresholdRaster : undefined) ?? item.raster;
      try {
        paths = rasterPaths(raster, item.effect, item.cutoff, item.options, { lineThickness, scale: item.scale, algorithm: item.effectAlgorithm });
      } catch (error) {
        paths = [];
        rasterError = error instanceof Error ? error.message : 'Could not generate image effect.';
      }
    }
    if (item.text !== undefined) {
      const alignment = item.alignment ?? 'Left';
      paths = item.handwriting ? handwritingPaths(item.handwriting, alignment) : textPaths(laidOutText(item), alignment);
    }
    let local = transform(paths, 0, 0, item.scale, 0);
    const ink = bounds(local);

    const fillJob = fillJobs.find(job => job.id === item.id);
    const entry = fills.get(item.id);
    const fill = fillJob && entry && sameFill(fillJob, entry.job) ? entry.result : undefined;
    const fillPending = !!fillJob && !fill;

    let w = item.is3d ? 60 * item.scale : ink.right - ink.left, h = item.is3d ? 40 * item.scale : ink.top - ink.bottom;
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
    const cx = item.is3d || wrapped || !paths.length ? 0 : (ink.left + ink.right) / 2;
    const cy = item.is3d || wrapped || !paths.length ? 0 : (ink.bottom + ink.top) / 2;
    const hw = Math.max(.25, w / 2), hh = Math.max(.25, h / 2);
    const fullRect = { left: cx - hw, right: cx + hw, bottom: cy - hh, top: cy + hh };
    const crop = item.crop && {
      left: item.crop.left * item.scale, right: item.crop.right * item.scale,
      bottom: item.crop.bottom * item.scale, top: item.crop.top * item.scale,
    };
    const rect = crop ?? fullRect;
    const { left, right, bottom, top } = rect;
    const frame = crop || wrapped || paths.length || item.raster || item.is3d ? transform([[[left, bottom], [right, bottom], [right, top], [left, top]]], item.x, item.y, 1, item.angle)[0] : undefined;
    const combined = fill?.paths ? [...local, ...fill.paths] : local;
    const visible = crop ? clipPaths(combined, crop) : combined;
    const source = transform(visible, item.x, item.y, 1, item.angle);
    return { item, source, frame, rect, fullRect, overflow: overflow && !crop, w, h, rasterError, fillError: fill?.error, fillPending,
      batches: crop ? previewBatches(visible) : [...previewBatches(local), ...(fill?.batches ?? [])] };
  }), [art, fillJobs, fills, lineThickness, stlJobs, stl.results]);
  const allPaths = useMemo(() => drawings.flatMap(drawing => drawing.source), [drawings]);
  const reach = reachableArea({ ...settings, width, height });
  const usableWidth = Math.max(0, reach.right - reach.left);
  const usableHeight = Math.max(0, reach.top - reach.bottom);
  const reachableCutout = reach.right > reach.left && reach.top > reach.bottom
    ? `M ${reach.left} ${height - reach.top} H ${reach.right} V ${height - reach.bottom} H ${reach.left} Z` : '';
  const box = bounds(allPaths);
  const start = allPaths.length && previewValid ? startPoint(anchor, box, allPaths[0][0], picked) : undefined;
  const fillPending = drawings.some(drawing => drawing.fillPending);
  const request = useMemo((): { job?: PlotJob; error?: string } => {
    if (stlError) return { error: stlError };
    if (stlPending) return {};
    if (traceError && drawings.some(({ item }) => item.id === traceError.id && item.traced)) return { error: traceError.message };
    const invalid = drawings.find(drawing => drawing.rasterError || drawing.fillError);
    if (invalid) return { error: invalid.rasterError ?? invalid.fillError };
    if (tracing || queuedTraces.current.size || fillPending || !allPaths.length) return {};
    if (drawings.some(drawing => drawing.overflow)) return { error: 'Text extends outside its box. Enlarge the box or reduce the font size.' };
    if (anchor === 'Pick on preview' && !start) return { error: 'Pick a start point or enter its coordinates.' };
    return { job: [allPaths, { ...settings, width, height }, anchor === 'First stroke' && !pause ? undefined : start, pause, snippets, dynamicPen, endpointDwells, dwellMin, dwellMax, false, flavor, liftWhileTraveling, lowerWhileTraveling, optimizeTravel] };
  }, [drawings, tracing, traceError, fillPending, stlPending, stlError, allPaths, settings, width, height, anchor, start?.[0], start?.[1], pause, snippets, dynamicPen, endpointDwells, dwellMin, dwellMax, flavor, liftWhileTraveling, lowerWhileTraveling, optimizeTravel]);
  const [estimate, setEstimate] = useState<{ job: PlotJob; result: PlotResult }>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const cancelExport = useRef<() => void>(undefined);
  const currentJob = useRef(request.job);
  currentJob.current = request.job;
  useEffect(() => {
    if (cancelExport.current) { cancelExport.current(); cancelExport.current = undefined; setExporting(false); }
  }, [request.job]);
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

  function addRosette() {
    const id = crypto.randomUUID();
    setArt(previous => [...previous, {
      id, name: 'Sample rosette', paths: rosettePaths, x: bedValid ? width / 2 : 100,
      y: bedValid ? height / 2 : 100, scale: bedValid ? Math.min(1, Math.min(width, height) / 100) : 1, angle: 0,
    }]);
    setSelected(id);
    setHandleMode('Resize');
    setPanel('Artwork');
  }

  function addText() {
    const id = crypto.randomUUID();
    const text = 'Text';
    setArt(previous => [...previous, {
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
    if (importing || project || !files.length) return;
    setImporting(true);
    if (files.some(file => /\.zip$/i.test(file.name) || file.type === 'application/zip')) {
      setImportErrors([]);
      try {
        if (files.length !== 1) throw new Error('Import a project ZIP by itself.');
        const archive = await readProject(files[0]);
        const restored: Artwork[] = [];
        for (const [i, item] of archive.artwork.entries()) restored.push(await restoreArtwork(item, archive.originals[i]));
        setProject({ setup: loadSetup(archive.setup), art: restored });
      } catch (error) {
        setImportErrors([error instanceof Error ? error.message : 'Could not open the project ZIP.']);
      } finally { setImporting(false); }
      return;
    }
    const loaded: Artwork[] = [], errors: string[] = [];
    for (const file of files) {
      try {
        const dxf = /\.dxf$/i.test(file.name);
        const is3d = /\.stl$/i.test(file.name);
        const vector = dxf || file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
        const bitmaps = vector || is3d ? undefined : await importBitmapRasters(file);
        const raster = bitmaps?.raster;
        const paths = is3d ? [] : raster ? bitmapPaths(raster, effect, cutoff, options) : await (dxf ? importDxf(file) : importSvg(file));
        const index = loaded.length;
        loaded.push({ id: crypto.randomUUID(), name: file.name, paths, raster, thresholdRaster: bitmaps?.thresholdRaster, rasterFile: raster ? file : undefined, importedSvg: vector, is3d: is3d || undefined, stlShader: is3d ? 'line-art' : undefined, dxfUnit: dxf ? 'Millimeters' : undefined, originalFile: file, effect, effectAlgorithm, cutoff, options,
          x: (bedValid ? width : 200) * (.5 + .18 * Math.sin(index * 2)),
          y: (bedValid ? height : 200) * (.5 + .18 * Math.sin(index * 3)),
          scale: bedValid && !dxf ? Math.min(1, Math.min(width, height) / 120) : 1, angle: 0 });
      } catch (error) {
        errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Could not load image.'}`);
      }
    }
    if (loaded.length) {
      setArt(previous => [...previous, ...loaded]);
      setSelected(loaded[loaded.length - 1].id);
      setHandleMode('Resize');
      setPanel('Artwork');
    }
    setImportErrors(errors);
    setImporting(false);
  }

  async function traceArtwork(item: Artwork, nativeRaster = item.nativeRaster) {
    if (!item.rasterFile || tracing) return;
    setTracing(item.id);
    setTraceError(undefined);
    try {
      const traceRaster = nativeRaster ?? (item.nativeRaster ? undefined : item.traceRaster) ?? await importRaster(item.rasterFile, 360);
      const worker = new Worker(new URL('./trace.worker.ts', import.meta.url), { type: 'module' });
      let paths: Paths;
      try {
        paths = await new Promise<Paths>((resolve, reject) => {
          worker.onmessage = ({ data }: MessageEvent<{ paths: Paths } | { error: string }>) => {
            if ('error' in data) reject(new Error(data.error));
            else resolve(data.paths);
          };
          worker.onerror = () => reject(new Error('The trace worker stopped before finishing.'));
          worker.postMessage([traceRaster, item.traceCutoff ?? 150, item.traceMode, item.traceOptions]);
        });
      } finally { worker.terminate(); }
      setArt(previous => previous.map(current => current.id === item.id ? { ...current, paths, traced: true, traceRaster, nativeRaster } : current));
            return true;
    } catch (error) {
      setTraceError({ id: item.id, message: error instanceof Error ? error.message : 'Could not trace this image.' });
    } finally {
      setTracing(undefined);
    }
  }

  function changeTrace(item: Artwork, change: Partial<Artwork>) {
    queuedTraces.current.add(item.id);
    setArt(previous => previous.map(current => current.id === item.id ? { ...current, ...change } : current));
  }

  useEffect(() => {
    if (tracing || !queuedTraces.current.size) return;
    for (const id of queuedTraces.current) {
      queuedTraces.current.delete(id);
      const item = art.find(candidate => candidate.id === id && candidate.traced);
      if (item) {
        void traceArtwork(item);
        break;
      }
    }
  }, [art, tracing]);

  async function changeRasterResolution(item: Artwork, enabled: boolean) {
    if (!item.rasterFile || !item.raster || tracing) return;
    try {
      setTraceError(undefined);
      setTracing(item.id);
      const nativeRaster = enabled ? await importRaster(item.rasterFile, 0) : undefined;
      if (item.traced) {
        await traceArtwork({ ...item, nativeRaster, traceRaster: undefined });
      } else {
        const paths = bitmapPaths(nativeRaster ?? item.raster, item.effect ?? 'line-art', item.cutoff, item.options);
        setArt(previous => previous.map(current => current.id === item.id ? { ...current, nativeRaster, traceRaster: undefined, paths } : current));
      }
    } catch (error) {
      setTraceError({ id: item.id, message: error instanceof Error ? error.message : 'Could not change image resolution.' });
    } finally { setTracing(undefined); }
  }

  function pointer(event: PointerEvent): Point | undefined {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [p.x, height - p.y];
  }

  function begin(event: PointerEvent<SVGSVGElement>) {
    if (!previewValid || drag.current || pan.current || sketch.current || marquee.current) return;
    if (event.button === 1 || event.button === 2) {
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
    if (tool) {
      if (point[0] < 0 || point[0] > width || point[1] < 0 || point[1] > height) return;
      sketch.current = { id: event.pointerId, start: point, tool };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const target = event.target as Element;
    const id = target.closest('[data-art]')?.getAttribute('data-art');
    const item = art.find(candidate => candidate.id === id);
    if (!item) {
      marquee.current = { id: event.pointerId, start: point, screen: [event.clientX, event.clientY] };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const wasSelected = selection.has(item.id);
    if (event.shiftKey && !target.closest('[data-handle]')) {
      const ids = [...selection].filter(id => id !== item.id);
      if (!wasSelected) ids.push(item.id);
      setPrimary(ids[0] ?? ''); setExtraSelection(ids.slice(1));
      return;
    }
    const handle = wasSelected ? target.closest('[data-handle]') : null;
    const drawing = handle ? drawings.find(drawing => drawing.item.id === item.id) : undefined;
    const frame = drawing?.frame;
    const corner = Number(handle?.getAttribute('data-corner'));
    const cropFrame = drawing && frame && handleMode === 'Resize' ? { rect: drawing.rect, limits: drawing.fullRect, corner } : undefined;
    const resizeSize = drawing ? item.crop ? Math.max(drawing.rect.right - drawing.rect.left, drawing.rect.top - drawing.rect.bottom) : Math.max(drawing.w, drawing.h) : 0;
    const opposite = frame ? frame[(corner + 2) % 4] : undefined;
    const center: Point | undefined = frame ? [(frame[0][0] + frame[2][0]) / 2, (frame[0][1] + frame[2][1]) / 2] : undefined;
    if (handle && handleMode === 'Rotate') setRotating(true);
    if (!wasSelected) { setHandleMode('Resize'); setSelected(item.id); }
    drag.current = { id: event.pointerId, item, start: point, screen: [event.clientX, event.clientY], mode: handle ? handleMode : 'Move', toggle: wasSelected && !handle && selection.size === 1, moved: false, center, opposite, resizeSize, cropFrame, group: wasSelected ? art.filter(entry => selection.has(entry.id)) : [item] };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function shapeAt(event: PointerEvent<SVGSVGElement>, drawing: NonNullable<typeof sketch.current>) {
    const point = pointer(event);
    if (!point) return [];
    return drawShape(drawing.tool, drawing.start, [Math.max(0, Math.min(width, point[0])), Math.max(0, Math.min(height, point[1]))], drawing.tool === 'Line' ? event.ctrlKey : event.shiftKey);
  }

  function marqueeRect(event: PointerEvent<SVGSVGElement>) {
    const active = marquee.current;
    if (!active || active.id !== event.pointerId || Math.hypot(event.clientX - active.screen[0], event.clientY - active.screen[1]) < 3) return;
    const point = pointer(event);
    if (point) return bounds([[active.start, point]]);
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    if (marquee.current?.id === event.pointerId) {
      setSelectionBox(marqueeRect(event));
      return;
    }
    const drawing = sketch.current;
    if (drawing?.id === event.pointerId) {
      setDraft(shapeAt(event, drawing));
      return;
    }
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
    const { item, start: origin, mode, cropFrame } = active;
    if (mode === 'Resize' && event.altKey && cropFrame) {
      const dx = point[0] - origin[0], dy = point[1] - origin[1];
      const cos = Math.cos(item.angle), sin = Math.sin(item.angle);
      const rect = resizeCrop(cropFrame.rect, cropFrame.limits, cropFrame.corner, [dx * cos + dy * sin, dy * cos - dx * sin], event.shiftKey);
      const crop = { left: rect.left / item.scale, right: rect.right / item.scale, bottom: rect.bottom / item.scale, top: rect.top / item.scale };
      setArt(previous => previous.map(entry => entry.id === item.id ? { ...entry, x: item.x, y: item.y, scale: item.scale, textWidth: item.textWidth, textHeight: item.textHeight, crop } : entry));
      return;
    }
    const pivot = mode === 'Resize' ? (event.shiftKey ? active.center : active.opposite) : undefined;
    const [cx, cy] = pivot ?? [item.x, item.y];
    const before = [origin[0] - cx, origin[1] - cy] as const;
    const after = [point[0] - cx, point[1] - cy] as const;
    let change: Partial<Artwork>;
    if (mode === 'Move') {
      const x = item.x + point[0] - origin[0], y = item.y + point[1] - origin[1];
      const dx = (event.ctrlKey ? Math.round(x) : x) - item.x;
      const dy = (event.ctrlKey ? Math.round(y) : y) - item.y;
      setArt(previous => previous.map(entry => {
        const initial = active.group.find(member => member.id === entry.id);
        return initial ? { ...entry, x: initial.x + dx, y: initial.y + dy } : entry;
      }));
      return;
    }
    if (Math.hypot(...before) < .001) return;
    else if (mode === 'Resize') {
      let ratio = Math.hypot(...after) / Math.hypot(...before);
      if (event.ctrlKey && Number.isFinite(active.resizeSize) && active.resizeSize > 0) {
        ratio = Math.max(1, Math.round(active.resizeSize * ratio)) / active.resizeSize;
      }
      if (item.text !== undefined && item.wrap && !item.handwriting) {
        const w = item.textWidth ?? 80, h = item.textHeight ?? 35;
        const factor = Math.max(.1 / w, .1 / h, ratio);
        const crop = item.crop;
        change = { textWidth: w * factor, textHeight: h * factor, x: cx + (item.x - cx) * factor, y: cy + (item.y - cy) * factor,
          crop: crop && { left: crop.left * factor, right: crop.right * factor, bottom: crop.bottom * factor, top: crop.top * factor } };
      } else {
        const scale = Math.max(.02, Math.min(100, item.scale * ratio));
        const factor = scale / item.scale;
        change = { scale, x: cx + (item.x - cx) * factor, y: cy + (item.y - cy) * factor };
      }
    }
    else change = { angle: dragRotation(item.angle, before, after, event.ctrlKey) };
    setArt(previous => previous.map(entry => entry.id === item.id ? { ...entry, crop: item.crop, ...change } : entry));
  }

  function clearDrag(pointerId: number) {
    if (marquee.current?.id === pointerId) {
      marquee.current = null;
      setSelectionBox(undefined);
    }
    if (sketch.current?.id === pointerId) {
      sketch.current = null;
      setDraft([]);
    }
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
    if (marquee.current?.id === event.pointerId) {
      const rect = marqueeRect(event);
      const ids = rect ? drawings.filter(({ frame }) => frame?.every(([x, y]) =>
        x >= rect.left && x <= rect.right && y >= rect.bottom && y <= rect.top,
      )).map(({ item }) => item.id) : [];
      setPrimary(ids[0] ?? '');
      setExtraSelection(ids.slice(1));
      setHandleMode('Resize');
      clearDrag(event.pointerId);
      return;
    }
    const drawing = sketch.current;
    if (drawing?.id === event.pointerId) {
      const path = shapeAt(event, drawing);
      if (path.length) {
        const { left, right, bottom, top } = bounds([path]);
        const x = (left + right) / 2, y = (bottom + top) / 2;
        const id = crypto.randomUUID();
        setArt(previous => [...previous, { id, name: drawing.tool, paths: transform([path], -x, -y, 1, 0), x, y, angle: 0, scale: 1 }]);
        setSelected(id);
        setHandleMode('Resize');
        setTool(undefined);
      }
      clearDrag(event.pointerId);
      return;
    }
    const active = drag.current;
    if (active?.id === event.pointerId && active.toggle && !active.moved && Math.hypot(event.clientX - active.screen[0], event.clientY - active.screen[1]) < 3) {
      setHandleMode(mode => mode === 'Resize' ? 'Rotate' : 'Resize');
    }
    if (active?.id === event.pointerId && active.moved) {
      const frames = new Map(drawings.filter(drawing => active.group.some(item => item.id === drawing.item.id) && drawing.frame).map(drawing => [drawing.item.id, bounds([drawing.frame!])]));
      setArt(previous => previous.map(item => {
        const frame = frames.get(item.id);
        if (!frame) return item;
        const dx = frame.right - frame.left > width ? width / 2 - (frame.left + frame.right) / 2 : Math.max(0, -frame.left) - Math.max(0, frame.right - width);
        const dy = frame.top - frame.bottom > height ? height / 2 - (frame.bottom + frame.top) / 2 : Math.max(0, -frame.bottom) - Math.max(0, frame.top - height);
        return { ...item, x: item.x + dx, y: item.y + dy };
      }));
    }
    clearDrag(event.pointerId);
  }

  function updateSelected(change: Partial<Artwork>) {
    setArt(previous => previous.map(item => item.id === selected ? { ...item, ...change } : item));
  }

  const removeSelected = useCallback(() => {
    if (!selection.size) return;
    const remaining = art.filter(item => !selection.has(item.id));
    for (const id of selection) hatchPresetApplied.current.delete(id);
    setArt(remaining);
    setSelected(remaining[0]?.id ?? '');
    setHandleMode('Resize');
  }, [art, selection, setSelected]);

  const alignable = drawings.filter(({ item, frame }) => selection.has(item.id) && frame);
  function alignArtwork(mode: number) {
    const group = bounds(alignable.map(({ frame }) => frame!));
    const gx = (group.left + group.right) / 2, gy = (group.bottom + group.top) / 2;
    const frames = new Map(alignable.map(({ item, frame }) => [item.id, bounds([frame!])]));
    setArt(previous => previous.map(item => {
      const frame = frames.get(item.id);
      if (!frame) return item;
      const x = (frame.left + frame.right) / 2, y = (frame.bottom + frame.top) / 2;
      if (mode === 0) return { ...item, x: item.x + width / 2 - gx, y: item.y + height / 2 - gy };
      if (mode === 1 || mode === 3) return { ...item, y: item.y + (mode === 1 ? height / 2 : gy) - y };
      return { ...item, x: item.x + (mode === 2 ? width / 2 : gx) - x };
    }));
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (project || aboutDialog.current?.open || event.defaultPrevented || event.isComposing || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      const command = event.ctrlKey || event.metaKey;
      if (event.key === 'Escape' && tool) {
        if (sketch.current) clearDrag(sketch.current.id);
        setTool(undefined);
        return;
      }
      if (drag.current || sketch.current) return;
      if (command && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        setPrimary(art[0]?.id ?? ''); setExtraSelection(art.slice(1).map(item => item.id));
        return;
      }
      if (command && event.key.toLowerCase() === 'c' && selection.size) {
        event.preventDefault();
        copied.current = drawings.filter(({ item }) => selection.has(item.id)).map(({ item, frame }) => ({ item, frame }));
        return;
      }
      if (command && event.key.toLowerCase() === 'v' && copied.current.length && previewValid && mouse.current) {
        const matrix = svg.current?.getScreenCTM();
        if (!matrix) return;
        event.preventDefault();
        const point = new DOMPoint(...mouse.current).matrixTransform(matrix.inverse());
        const frames = copied.current.flatMap(({ frame }) => frame ? [frame] : []);
        const box = frames.length ? bounds(frames) : undefined;
        const cx = box ? (box.left + box.right) / 2 : copied.current[0].item.x;
        const cy = box ? (box.bottom + box.top) / 2 : copied.current[0].item.y;
        let dx = point.x - cx, dy = height - point.y - cy;
        if (box) {
          dx += box.right - box.left > width ? width / 2 - (cx + dx) : Math.max(0, -box.left - dx) - Math.max(0, box.right + dx - width);
          dy += box.top - box.bottom > height ? height / 2 - (cy + dy) : Math.max(0, -box.bottom - dy) - Math.max(0, box.top + dy - height);
        }
        const copies = copied.current.map(({ item }) => ({ ...item, id: crypto.randomUUID(), x: item.x + dx, y: item.y + dy }));
        setArt(previous => [...previous, ...copies]);
        setPrimary(copies[0].id); setExtraSelection(copies.slice(1).map(item => item.id));
        setHandleMode('Resize');
        return;
      }
      if (!selection.size) return;
      if (!command && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        if (!event.repeat) removeSelected();
        return;
      }
      const axis = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 'x' : event.key === 'ArrowUp' || event.key === 'ArrowDown' ? 'y' : undefined;
      if (!axis) return;
      event.preventDefault();
      const direction = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1;
      const step = event.shiftKey ? 10 : 1;
      const frames = new Map(drawings.filter(drawing => drawing.frame).map(drawing => [drawing.item.id, bounds([drawing.frame!])]));
      setArt(previous => previous.map(item => {
        if (!selection.has(item.id)) return item;
        if (command) return { ...item, angle: nextIncrement(item.angle, Math.PI / 12, direction) };
        let value = nextIncrement(item[axis], step, direction);
        const frame = frames.get(item.id);
        if (frame) {
          const low = axis === 'x' ? frame.left : frame.bottom, high = axis === 'x' ? frame.right : frame.top, limit = axis === 'x' ? width : height;
          const delta = value - item[axis];
          value += high - low > limit ? limit / 2 - (low + high) / 2 - delta : Math.max(0, -low - delta) - Math.max(0, high + delta - limit);
        }
        return { ...item, [axis]: value };
      }));
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [art, drawings, height, previewValid, project, removeSelected, selection, tool, width]);

  const active = art.find(item => item.id === selected);

  const activeHandwriting = !!active?.handwriting;
  const activeDrawing = drawings.find(({ item }) => item.id === selected);

  function applyEffect(effect: Effect, cutoff: number, options = active?.options ?? effectOptions(), effectAlgorithm = active?.effectAlgorithm ?? 'bayer') {
    if (!active?.raster) return;
    setEffectDefaults({ effect, effectAlgorithm, cutoff, options });
    updateSelected({ effect, effectAlgorithm, cutoff, options, paths: bitmapPaths(active.nativeRaster ?? active.raster, effect, cutoff, options) });
  }

  function updateOption(key: keyof EffectOptions, value: number) {
    if (active?.effect && Number.isFinite(value)) {

      applyEffect(active.effect, active.cutoff ?? 150, effectOptions({ ...active.options, [key]: value }));
    }
  }

  function hatchLayerControls(id: string, options: EffectOptions, apply: (options: EffectOptions) => void) {
    const change = (key: keyof EffectOptions, value: number) => {
      if (hatchLayers.some(([enabled, angle]) => key === enabled || key === angle)) hatchPresetApplied.current.delete(id);
      apply(effectOptions({ ...options, [key]: value }));
    };
    const enabledCount = hatchLayers.filter(([key]) => options[key] >= .5).length;
    const resetButton = (label: string, title: string, reset: () => void) => <div className="toolbar">
      <button type="button" className="secondary icon-control" aria-label={label} title={title} onClick={reset}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 1 2.6 6.4M3 12V5m0 7h7" /></svg>
      </button>
    </div>;
    return <>
      {hatchLayers.map(([enabled, angle, cutoff], index) => {
        const checked = options[enabled] >= .5;
        const last = checked && enabledCount === 1;
        return <div key={enabled} role="group" aria-label={`Layer ${index + 1}`}>
          <label className="check" title={last ? 'At least one hatch layer must be enabled' : undefined}><input type="checkbox" checked={checked} disabled={last} onChange={event => change(enabled, Number(event.currentTarget.checked))} /> Layer {index + 1}</label>
          {checked && <div className="fields">
            {effectSlider(angle, index === 0 ? 'Line angle (°)' : 'Relative angle (°)', 1, options, change)}
            {effectSlider(cutoff, 'Brightness cutoff', 1, options, change)}
          </div>}
        </div>;
      })}
      <div className="fields offsets" role="group" aria-label="Reset hatch controls">
        {resetButton('Reset or rotate hatch angles', 'Reset hatch angles for enabled layers. Click again to rotate by 15°.', () => {
          apply(resetHatchAngles(options, hatchPresetApplied.current.has(id)));
          hatchPresetApplied.current.add(id);
        })}
        {resetButton('Reset brightness cutoffs', 'Reset all hatch brightness cutoffs to their defaults.', () => apply(resetHatchCutoffs(options)))}
      </div>
    </>;
  }

  function ditherControls(algorithm: DitherAlgorithm, cutoff: number, options: Partial<EffectOptions> | undefined,
    changeAlgorithm: (algorithm: DitherAlgorithm) => void, changeCutoff: (cutoff: number) => void, changeOption = updateOption) {
    return <>
      <label>Algorithm<select value={algorithm} onChange={event => changeAlgorithm(event.currentTarget.value as DitherAlgorithm)}>{Object.entries(ditherAlgorithms).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label>Dither darkness: {cutoff}<input type="range" min={1} max={254} value={cutoff} onChange={event => changeCutoff(event.currentTarget.valueAsNumber)} /></label>
      <div className="fields offsets">
        {effectSlider('density', 'Density (%)', 1, options, changeOption)}
        {effectSlider('mark', 'Mark length (%)', 1, options, changeOption)}
      </div>
    </>;
  }

  function effectSlider(key: keyof EffectOptions, label: string, step = 1, options: Partial<EffectOptions> | undefined = active?.options, change = updateOption) {
    const [fallback, min, max] = effectLimits[key];
    const value = options?.[key] ?? fallback;
    return <label>{label}: {value}<input type="range" min={min} max={max} step={step} value={value}
      onChange={event => change(key, event.currentTarget.valueAsNumber)} /></label>;
  }

  function field(key: keyof Settings, label: string, units = 1) {
    const stored = settings[key];
    const display = units === 1 ? stored : Number((stored / units).toPrecision(12));
    const isSpeed = key.endsWith('Feed');
    return <label>{label}<input type="number" min={isSpeed ? 0 : undefined} step="any" value={Number.isFinite(display) ? display : ''}
      onChange={event => {
        const value = event.currentTarget.valueAsNumber;
        if (isSpeed && value < 0) return;
        setSettings(previous => ({ ...previous, [key]: value * units }));
      }} /></label>;
  }

  async function downloadProject() {
    setExportMenu(false);
    setPackingProject(true);
    setExportError(undefined);
    try {
      const name = 'plotzilla-project.zip';
      const browser = window as Window & {
        showSaveFilePicker?: (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;
      };
      const handle = await browser.showSaveFilePicker?.({ suggestedName: name, types: [{ description: 'Plotzilla project ZIP', accept: { 'application/zip': ['.zip'] } }] });
      const setup = { preset, flavor, settings, lineThickness, anchor, picked, pause, dynamicPen, endpointDwells, dwellMin, dwellMax, snippets, liftWhileTraveling, lowerWhileTraveling, optimizeTravel };
      const items = art.map(({ raster, thresholdRaster, nativeRaster, traceRaster, rasterFile, originalFile, ...item }) => ({ ...item, nativeResolution: !!nativeRaster }));
      const archive = await makeProject(setup, items, art.map(item => item.originalFile ?? item.rasterFile));
      if (handle) {
        const file = await handle.createWritable();
        await file.write(archive);
        await file.close();
      } else downloadFile(archive, 'application/zip', name);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setExportError(error instanceof Error ? error.message : 'Could not write the project ZIP.');
    } finally { setPackingProject(false); }
  }

  function loadProject() {
    if (!project) return;
    const { setup: s, art } = project;
    queuedTraces.current.clear();
    hatchPresetApplied.current.clear();
    cancelExport.current?.();
    setExporting(false);
    setExportMenu(false);
    setExportError(undefined);
    setTraceError(undefined);
    setHandwritingError(undefined);
    setImportErrors([]);
    setArt(art);
    setSelected('');
    setView(wholeBed);
    setTool(undefined);
    setDraft([]);
    setPicking(false);
    setHandleMode('Resize');
    setPanel('Machine');
    setPreset(s.preset);
    setFlavor(s.flavor);
    setSettings(s.settings);
    setLineThickness(s.lineThickness);
    setThicknessInput(String(s.lineThickness));
    setAnchor(s.anchor);
    setPicked(s.picked);
    setPause(s.pause);
    setDynamicPen(s.dynamicPen);
    setLiftWhileTraveling(s.liftWhileTraveling);
    setLowerWhileTraveling(s.lowerWhileTraveling);
    setOptimizeTravel(s.optimizeTravel);
    setEndpointDwells(s.endpointDwells);
    setDwellMin(s.dwellMin);
    setDwellMax(s.dwellMax);
    setSnippets(s.snippets);
    setEffectDefaults(newBitmapDefaults());
    projectDialog.current?.close();
  }

  async function downloadSvg(paths: Paths, name: string) {
    try {
      setExportError(undefined);
      const browser = window as Window & {
        showSaveFilePicker?: (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;
      };
      const handle = await browser.showSaveFilePicker?.({ suggestedName: name, types: [{ description: 'SVG image', accept: { 'image/svg+xml': ['.svg'] } }] });
      const contents = pathsToSvg(paths, lineThickness);
      if (handle) {
        const file = await handle.createWritable();
        await file.write(contents);
        await file.close();
      } else downloadFile(contents, 'image/svg+xml', name);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setExportError(error instanceof Error ? error.message : 'Could not save the SVG.');
    }
  }

  async function download() {
    if (!request.job || seconds === undefined || exporting) return;
    const originalJob = request.job;
    const job = [...originalJob] as PlotJob;
    job[9] = true;
    const name = 'plotzilla.gcode';
    const browser = window as Window & {
      showSaveFilePicker?: (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;
    };
    setExporting(true);
    setExportError(undefined);
    let handle: FileSystemFileHandle | undefined;
    try {
      handle = await browser.showSaveFilePicker?.({
        suggestedName: name,
        types: [{ description: 'G-code', accept: { 'text/plain': ['.gcode'] } }],
      });
    } catch (error) {
      setExporting(false);
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setExportError(error instanceof Error ? error.message : 'Could not open the save dialog.');
      }
      return;
    }
    if (currentJob.current !== originalJob) { setExporting(false); return; }
    cancelExport.current = startPlotJob(job, async result => {
      cancelExport.current = undefined;
      try {
        if (currentJob.current !== originalJob) return;
        if ('error' in result) throw new Error(result.error);
        if (handle) {
          const file = await handle.createWritable();
          if (currentJob.current !== originalJob) { await file.abort(); return; }
          await file.write(result.gcode);
          if (currentJob.current !== originalJob) { await file.abort(); return; }
          await file.close();
        } else {
          downloadFile(result.gcode, 'text/plain', name);
        }
      } catch (error) {
        setExportError(error instanceof Error ? error.message : 'Could not save the G-code file.');
      } finally {
        setExporting(false);
      }
    });
  }

  return <>
    <header>
      <button type="button" className="brand about-trigger" aria-haspopup="dialog" aria-label="About Plotzilla" onClick={openAbout}><img src={new URL('../logo/plotzilla-64.png', import.meta.url).href} alt="" width={40} height={40} /> Plotzilla</button>
      <button type="button" className="app-version about-trigger" aria-haspopup="dialog" onClick={openAbout}>Version {version}</button>
    </header>
    <main>
      <section className="workspace" aria-labelledby="workspace-title">
        <h1 id="workspace-title" className="eyebrow">WORKSPACE</h1>
        {importErrors.length > 0 && <ul className="hint" role="status">{importErrors.map((error, i) => <li key={i}>{error}</li>)}</ul>}
        <div className="toolbar" aria-label="Artwork controls">
          <label className="import icon-control" title={importing ? 'Importing…' : 'Import'}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4" /></svg>
                      <input aria-label={importing ? 'Importing artwork' : 'Import artwork'} type="file" multiple accept="image/png,image/jpeg,image/webp,image/bmp,image/gif,image/avif,image/svg+xml,.svg,.dxf,application/dxf,.stl,model/stl,application/zip,.zip" disabled={importing} onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length) void loadImages(files);
          }} /></label>
          <button type="button" className="secondary icon-control" onClick={addRosette} aria-label="Add sample rosette" title="Add sample rosette">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5C16 0 21 5 19 9C25 11 22 17 18 17C17 23 10 23 9 18C3 20 0 14 5 11C2 5 8 1 12 5Z" /><circle cx="12" cy="12" r="3" /></svg>
          </button>
          <button type="button" className="secondary icon-control" onClick={addText} aria-label="Add text" title="Add text">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7V4h14v3M10 4v15m-4 0h8m3-4h6m-3-3v6" /></svg>
          </button>
          <button type="button" className="secondary icon-control" disabled={!active} onClick={removeSelected} aria-label="Remove selected artwork" title="Remove selected artwork" aria-keyshortcuts="Delete Backspace">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7" /></svg>
          </button>
          {(['Line', 'Rectangle'] as const).map(shape => <button key={shape} type="button" className="secondary icon-control" aria-label={`Draw ${shape.toLowerCase()}`} title={shape === 'Line' ? 'Draw line (drag; Ctrl to snap to 45°)' : 'Draw rectangle (drag; Shift for square)'} aria-pressed={tool === shape} disabled={!previewValid} onClick={() => { setPicking(false); setTool(tool === shape ? undefined : shape); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={shape === 'Line' ? 'M4 20 20 4' : 'M3 5h18v14H3z'} /></svg>
          </button>)}
          {alignmentTools.map(([label, icon], index) => <button key={label} type="button" className="secondary icon-control" aria-label={label} title={label} disabled={!bedValid || alignable.length < (index >= 3 ? 2 : 1)} onClick={() => alignArtwork(index)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>
          </button>)}
        </div>
        {picking && <p className="hint">Click a point on the machine bed.</p>}
        <div className="stage offsets" onDragEnter={event => {
          if (event.dataTransfer.types.includes('Files')) setDropDepth(depth => depth + 1);
        }} onDragLeave={event => {
          if (event.dataTransfer.types.includes('Files')) setDropDepth(depth => Math.max(0, depth - 1));
        }} onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = importing ? 'none' : 'copy';
        }} onDrop={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDropDepth(0);
          void loadImages(Array.from(event.dataTransfer.files));
        }}>
          {previewValid ? <svg ref={svg} className={panning ? 'panning' : picking || tool ? 'picking' : rotating ? 'rotating' : undefined} viewBox={`${view.x * width} ${view.y * height} ${width / view.zoom} ${height / view.zoom}`} role="img" aria-label="Plotter bed, artwork, combined plot area and start point" onContextMenu={event => event.preventDefault()} onPointerDown={begin} onPointerMove={move} onPointerUp={endDrag} onPointerCancel={event => clearDrag(event.pointerId)} onLostPointerCapture={event => clearDrag(event.pointerId)}>
            <defs><pattern id="unreachable-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="5" height="5" fill="var(--unreachable)" /><path d="M 0 0 V 5" stroke="var(--hatch)" strokeWidth="1" />
            </pattern></defs>
            <rect className="bed" width={width} height={height} vectorEffect="non-scaling-stroke" />
            <path d={`M 0 0 H ${width} V ${height} H 0 Z ${reachableCutout}`} fill="url(#unreachable-hatch)" fillRule="evenodd" pointerEvents="none" />
            <g transform={`translate(0 ${height})`}>
              {[...drawings.filter(drawing => !selection.has(drawing.item.id)), ...drawings.filter(drawing => selection.has(drawing.item.id))].map(({ item, batches, frame, overflow }) => {
                if (!frame) return null;
                const selectedArt = selection.has(item.id);
                const size = Math.min(width, height) * .009 / view.zoom;
                return <g key={item.id} data-art={item.id} className={selectedArt ? 'selected-art' : undefined}>
                  <polygon className={overflow ? 'art-hit overflow' : 'art-hit'} points={frame.map(([x, y]) => `${x},${-y}`).join(' ')} vectorEffect="non-scaling-stroke" />
                  <g className="plot-strokes" strokeWidth={lineThickness} transform={`translate(${item.x} ${-item.y}) rotate(${-item.angle * 180 / Math.PI})`}>
                    {batches.map((d, i) => <path key={i} d={d} />)}
                  </g>
                  {selectedArt && selection.size === 1 && !picking && !tool && frame.map(([x, y], i) => handleMode === 'Resize'
                    ? <rect key={i} data-handle="resize" data-corner={i} x={x - size} y={-y - size} width={2 * size} height={2 * size} vectorEffect="non-scaling-stroke"><title>Resize (Alt/Option to crop)</title></rect>
                    : <circle key={i} data-handle="rotate" cx={x} cy={-y} r={size} vectorEffect="non-scaling-stroke" />)}
                </g>;
              })}
              {selectionBox && <rect className="selection-box" x={selectionBox.left} y={-selectionBox.top} width={selectionBox.right - selectionBox.left} height={selectionBox.top - selectionBox.bottom} vectorEffect="non-scaling-stroke" />}
              {draft.length > 0 && <g className="plot-strokes" strokeWidth={lineThickness} pointerEvents="none"><polyline points={draft.map(([x, y]) => `${x},${-y}`).join(' ')} /></g>}
              {allPaths.length > 0 && <rect className="plot-area" x={box.left} y={-box.top} width={box.right - box.left} height={box.top - box.bottom} vectorEffect="non-scaling-stroke" />}
              {start && <path className="start-point" d="M-1 -1 L1 1 M-1 1 L1 -1" transform={`translate(${start[0]} ${-start[1]}) scale(${Math.min(width, height) * .009 / view.zoom})`} vectorEffect="non-scaling-stroke" />}
            </g>
          </svg> : <p role="status">Enter valid bed dimensions and pen offsets.</p>}
          {dropDepth > 0 && !importing && <div className="drop-overlay">Drop file here</div>}
        </div>
        <footer><span>Origin: lower left</span><span>{Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? `${width} × ${height} mm${previewValid ? ` (${Number(usableWidth.toFixed(3))} × ${Number(usableHeight.toFixed(3))} mm)` : ''}` : 'Invalid bed size'}</span><span title="Uses commanded speeds and assumed acceleration (XY: 500 mm/s², Z: 100 mm/s²), with slowdown at corners. Actual firmware settings may differ. Excludes initial travel, homing, custom G-code and manual pauses.">{stlPending && !stlError ? 'Projecting 3D artwork…' : fillPending ? 'Calculating fill…' : seconds !== undefined ? `Estimated plot time: ${formatDuration(seconds)} · ${allPaths.length.toLocaleString()} strokes` : request.job && !plotError ? 'Estimating plot time…' : 'Estimated plot time: —'}</span></footer>
      </section>
      <aside aria-labelledby="settings-title">
        <h2 id="settings-title" className="eyebrow">SETTINGS</h2>
        <fieldset className="setup-nav"><legend className="sr-only">Setup section</legend>{panels.map(name => <label key={name}>
          <input type="radio" name="setup-section" checked={panel === name} onChange={() => setPanel(name)} /> <span>{name}</span>
        </label>)}</fieldset>
        <div className="setup-body">
        <section hidden={panel !== 'Machine'}>
        <h3>Machine settings</h3>
        <label>Plotter profile<select value={preset} onChange={event => setPreset(event.target.value as Preset)}>
          {Object.keys(presets).map(name => <option key={name}>{name}</option>)}
        </select></label>
        {preset === 'Custom' && <div className="fields offsets">{field('width', 'Width (mm)')}{field('height', 'Height (mm)')}</div>}
        <div className="fields offsets">{field('offsetX', 'Pen offset X (mm)')}{field('offsetY', 'Pen offset Y (mm)')}</div>
        <p className="hint">Hotend to pen: right is +X, down in the preview is −Y.</p>
        <h3>Pen and movement</h3><div className="fields">{field('up', 'Pen-up Z (mm)')}{field('down', 'Pen-down Z (mm)')}{field('drawFeed', 'Draw (mm/s)', 60)}{field('travelFeed', 'Travel (mm/s)', 60)}{field('zFeed', 'Z speed (mm/s)', 60)}<label>Line thickness (mm)<input type="number" min={minPenWidth} max={maxPenWidth} step="any" value={thicknessInput} aria-invalid={!thicknessValid} onChange={event => {
          const { value, valueAsNumber } = event.currentTarget;
          setThicknessInput(value);
          if (validPenWidth(valueAsNumber)) setLineThickness(valueAsNumber);
        }} onBlur={() => { if (!thicknessValid) setThicknessInput(String(lineThickness)); }} /></label></div>
                {!thicknessValid && <p className="hint" role="status">Enter a line thickness between {minPenWidth} and {maxPenWidth} mm. Using {lineThickness} mm for now.</p>}
                <label className="check" title="Between strokes, XY moves while the pen rises. The tip may drag before it clears the paper."><input type="checkbox" aria-description="Between strokes, XY moves while the pen rises. The tip may drag before it clears the paper." checked={liftWhileTraveling} onChange={event => setLiftWhileTraveling(event.target.checked)} /> Lift while traveling</label>
                <label className="check" title="Between strokes, the pen lowers as XY approaches the next stroke. The tip may touch the paper early."><input type="checkbox" aria-description="Between strokes, the pen lowers as XY approaches the next stroke. The tip may touch the paper early." checked={lowerWhileTraveling} onChange={event => setLowerWhileTraveling(event.target.checked)} /> Lower while traveling</label>
                <label className="check" title="Slows the pen at the start and end of each stroke."><input type="checkbox" aria-description="Slows the pen at the start and end of each stroke." checked={dynamicPen} onChange={event => {
                  setDynamicPen(event.target.checked);
                }} /> Dynamic pen</label>
                {dynamicPen && <>
                  <label className="check" title="Pauses after each stroke. Use equal times for a fixed pause, or different times for a variable pause."><input type="checkbox" aria-description="Pauses after each stroke. Use equal times for a fixed pause, or different times for a variable pause." checked={endpointDwells} onChange={event => {
                    setEndpointDwells(event.target.checked);
                  }} /> Endpoint dwells</label>
                  {endpointDwells && <div className="fields">{([
                    ['Min dwell (ms)', dwellMin, setDwellMin], ['Max dwell (ms)', dwellMax, setDwellMax],
                  ] as const).map(([label, value, setValue]) => <label key={label}>{label}<input type="number" min={1} max={10000} step={1} value={Number.isFinite(value) ? value : ''} onChange={event => {
                    setValue(event.currentTarget.valueAsNumber);
                  }} /></label>)}</div>}

                </>}
        <h3>Startup</h3>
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
        {pause && <p className="hint">Uses <code>{gcodeFlavors[flavor].pause}</code>. {flavor === 'Klipper' ? 'Requires [pause_resume] in Klipper.' : flavor === 'RepRapFirmware' ? 'Use with a file-based job.' : 'Verify that your controller and sender support pause and resume.'}</p>}
        <h3>G-code generation</h3>
        <label className="offsets">G-code flavor<select value={flavor} onChange={event => {
          const next = event.target.value as GcodeFlavor;
          setSnippets(previous => previous.start === gcodeFlavors[flavor].start ? { ...previous, start: gcodeFlavors[next].start } : previous);
          setFlavor(next);
        }}>
          {Object.keys(gcodeFlavors).map(name => <option key={name}>{name}</option>)}
        </select></label>
        <label className="check" title="May reorder and reverse strokes to reduce pen-up travel."><input type="checkbox" aria-description="May reorder and reverse strokes to reduce pen-up travel." checked={optimizeTravel} onChange={event => setOptimizeTravel(event.target.checked)} /> Optimize travel paths</label>
        <h3>Custom G-code</h3>
        {(['start', 'end'] as const).map(key => <label key={key} className="offsets">Custom {key} G-code<textarea rows={key === 'start' ? 5 : 3} spellCheck={false} value={snippets[key]} onChange={event => {
          setSnippets({ ...snippets, [key]: event.target.value });
        }} /></label>)}

        </section>
        <section hidden={panel !== 'Artwork'}>

        {active?.is3d && active.originalFile && <>
          <StlViewer key={active.id} file={active.originalFile} sharedMesh mesh={stl.results.get(active.id)?.mesh} initialView={active.stlView ?? initialStlView} onViewChange={view => setArt(previous => previous.map(item => item.id === active.id ? { ...item, stlView: view } : item))} />
          <h3>Shader</h3><label>Shader<select value={active.stlShader ?? 'grease-pencil'} onChange={event => updateSelected({ stlShader: event.currentTarget.value as StlShader })}>{Object.entries(stlShaders).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          {active.stlShader === 'line-art' ? (() => {
            const options = active.stlLineArt ?? defaultLineArt;
            return <>
              <label className="check"><input type="checkbox" checked={options.background} onChange={event => updateSelected({ stlLineArt: { ...options, background: event.currentTarget.checked } })} /> Show background</label>
              <label className="check"><input type="checkbox" checked={options.silhouette} onChange={event => updateSelected({ stlLineArt: { ...options, silhouette: event.currentTarget.checked } })} /> Show silhouette</label>
              {lineArtKeys.map(key => {
              const { label, min, max, step } = lineArtControls[key];
              const value = options[key];
              return <label key={key}>{label} ({key === 'distance' ? `${value.toFixed(2)} mm` : key === 'weight' ? `×${value + 1}` : `${value}%`})<input type="range" min={min} max={max} step={step} value={value} onChange={event => updateSelected({ stlLineArt: { ...options, [key]: event.currentTarget.valueAsNumber } })} /></label>;
              })}
            </>;
          })() : active.stlShader === 'cross-hatch' ? (() => {
            const options = active.stlCrossHatch ?? defaultCrossHatch;
            const update = (patch: Partial<CrossHatch>) => updateSelected({ stlCrossHatch: { ...options, ...patch } });

            return <>
              <label>Light intensity ({options.intensity}%)<input type="range" min={0} max={maxHatchIntensity} value={options.intensity} onChange={event => update({ intensity: event.currentTarget.valueAsNumber })} /></label>

              <label className="check"><input type="checkbox" checked={options.background} onChange={event => update({ background: event.currentTarget.checked })} /> Show background</label>
              <label className="check"><input type="checkbox" checked={options.silhouette} onChange={event => update({ silhouette: event.currentTarget.checked })} /> Show silhouette</label>
              {effectSlider('spacing', 'Line spacing (mm)', .1, options.hatch, (_, spacing) => update({ hatch: { ...options.hatch, spacing } }))}
              {hatchLayerControls(active.id, options.hatch, hatch => update({ hatch }))}
            </>;
          })() : active.stlShader === 'dither' ? (() => {
            const options = active.stlDither ?? defaultStlDither;
            const update = (patch: Partial<StlDither>) => updateSelected({ stlDither: { ...options, ...patch } });
            return <>

              <label>Light intensity ({options.intensity}%)<input type="range" min={0} max={maxHatchIntensity} value={options.intensity} onChange={event => update({ intensity: event.currentTarget.valueAsNumber })} /></label>
              <label className="check"><input type="checkbox" checked={options.silhouette} onChange={event => update({ silhouette: event.currentTarget.checked })} /> Show silhouette</label>
              {ditherControls(options.algorithm, options.cutoff, options, algorithm => update({ algorithm }), cutoff => update({ cutoff }), (key, value) => update({ [key]: value }))}
            </>;
          })() : <label>Simplify ({(active.stlSimplify ?? 0).toFixed(2)} mm)<input type="range" min={0} max={maxStlSimplify} step={.01} value={active.stlSimplify ?? 0} onChange={event => updateSelected({ stlSimplify: event.currentTarget.valueAsNumber })} /></label>}
          {stlError && <p className="hint" role="status">{stlError}</p>}
        </>}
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
        {active?.rasterFile && <>
          <h3>Resolution</h3>
          <label className="check" title="Use original image pixels for raster effects and SVG tracing, up to 2 million pixels."><input type="checkbox" checked={!!active.nativeRaster} disabled={!!tracing} onChange={event => void changeRasterResolution(active, event.target.checked)} /> Use native image resolution</label>
        </>}
        {active?.rasterFile && <section aria-labelledby="trace-title">
          <h3 id="trace-title">Trace bitmap</h3>
          {active.traced && <label>Trace mode<select value={active.traceMode ?? 'outline'} onChange={event => changeTrace(active, { traceMode: event.target.value as TraceMode })}>
            {Object.entries(traceModes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>}
          {active.traced && active.traceMode === 'dither' && <div className="fields offsets">{([
            ['darkness', 'Darkness', 150, 1, 254, 1], ['density', 'Density (%)', 100, 10, 500, 1], ['mergeDistance', 'Merge distance (grid cells)', 2, 1, 8, .25],
          ] as const).map(([key, label, fallback, min, max, step]) => <label key={key}>{label}: {active.traceOptions?.[key] ?? fallback}<input type="range" min={min} max={max} step={step} value={active.traceOptions?.[key] ?? fallback} onChange={event => changeTrace(active, { traceOptions: { ...active.traceOptions, [key]: event.currentTarget.valueAsNumber } })} /></label>)}</div>}
          {active.traced && active.traceMode !== 'dither' && <label>Brightness threshold: {active.traceCutoff ?? 150}<input type="range" min={1} max={254} value={active.traceCutoff ?? 150} onChange={event => changeTrace(active, { traceCutoff: event.currentTarget.valueAsNumber })} /></label>}

          {active.traced && active.traceMode !== 'dither' && <>
            <label className="check"><input type="checkbox" checked={active.traceOptions?.faint !== undefined} disabled={!!tracing} onChange={event => changeTrace(active, { traceOptions: { ...active.traceOptions, faint: event.target.checked ? Math.min(255, (active.traceCutoff ?? 150) + 35) : undefined } })} /> Recover faint lines</label>
            {active.traceOptions?.faint !== undefined && <label>Faint-line threshold: {active.traceOptions.faint}<input type="range" min={2} max={255} value={active.traceOptions.faint} onChange={event => changeTrace(active, { traceOptions: { ...active.traceOptions, faint: event.currentTarget.valueAsNumber } })} /></label>}
            {active.traceMode === 'centerline' && <>
              <label className="check"><input type="checkbox" checked={active.traceOptions?.cleanup !== undefined} disabled={!!tracing} onChange={event => changeTrace(active, { traceOptions: { ...active.traceOptions, cleanup: event.target.checked ? 40 : undefined } })} /> Clean up centerlines</label>
              {active.traceOptions?.cleanup !== undefined && <label>Cleanup intensity: {active.traceOptions.cleanup}<input type="range" min={1} max={100} value={active.traceOptions.cleanup} onChange={event => changeTrace(active, { traceOptions: { ...active.traceOptions, cleanup: event.currentTarget.valueAsNumber } })} /></label>}
            </>}
          </>}
          {active.traced && tracing === active.id && <p className="hint" role="status">Tracing…</p>}
          {active.traced && <h3>File</h3>}
          <div className="tools offsets">
            {!active.traced && <button type="button" className="secondary" disabled={!!tracing} onClick={() => void traceArtwork(active)}>{tracing === active.id ? 'Tracing…' : 'Convert to SVG'}</button>}
            {active.traced && <>
              <button type="button" className="secondary" disabled={!!tracing || traceError?.id === active.id || !activeDrawing?.source.length || !!activeDrawing?.fillError || !!activeDrawing?.fillPending} onClick={() => {
                if (activeDrawing) void downloadSvg(activeDrawing.source, `${active.name.replace(/\.[^.]+$/, '')}-trace.svg`);
              }}>Download SVG</button>
              <button type="button" className="secondary" disabled={tracing === active.id} onClick={() => {
                if (active.raster) updateSelected({ traced: false, paths: bitmapPaths(active.nativeRaster ?? active.raster, active.effect ?? 'line-art', active.cutoff, active.options) });
                setTraceError(undefined);
              }}>Restore bitmap</button>
            </>}
          </div>

          {traceError?.id === active.id && <p className="hint" role="status">{traceError.message}</p>}
        </section>}
        {active && isSvgArtwork(active) && <section aria-labelledby="path-operations-title">
          <h3 id="path-operations-title">Path operations</h3>
          <label>Path smoothing: {active.smoothing ?? 0}%<input type="range" min={0} max={100} value={active.smoothing ?? 0} onChange={event => updateSelected({ smoothing: event.currentTarget.valueAsNumber })} /></label>
          {(active.importedSvg || (active.traced && (active.traceMode ?? 'outline') === 'outline')) && <>
            <label className="check"><input type="checkbox" checked={!!active.traceFill} onChange={event => updateSelected({ traceFill: event.target.checked })} /> Fill closed outlines</label>
            {active.traceFill && <label className="check"><input type="checkbox" checked={!!active.traceFillZigZag} onChange={event => updateSelected({ traceFillZigZag: event.target.checked })} /> Zig Zag</label>}
            {activeDrawing?.fillError && <p className="hint" role="status">{activeDrawing.fillError}</p>}
          </>}
        </section>}
        {active?.raster && !active.traced && <section aria-labelledby="effects-title">
          <h3 id="effects-title">Image effects</h3>
          <label>Effect<select value={active.effect} onChange={event => applyEffect(event.target.value as Effect, active.cutoff ?? 150)}>
            {Object.entries(effects).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          {active.effect !== 'dither' && active.effect !== 'cross-hatch' && <label className="offsets">Brightness cutoff: {active.cutoff}
            <input type="range" min={1} max={254} value={active.cutoff} onChange={event => applyEffect(active.effect!, event.currentTarget.valueAsNumber)} />
          </label>}
          {active.effect === 'line-art' && (() => {
            const maxSpacing = effectLimits.thresholdSpacing[2];
            const spacing = active.options?.thresholdSpacing || Math.min(lineThickness, maxSpacing);
            return <>
              <div className="offsets">{effectSlider('pixelate', 'Pixelate')}</div>
              <label className="offsets">Line spacing (mm): {spacing}
                <input type="range" min={minPenWidth} max={maxSpacing} step="0.1" value={spacing} onChange={event => updateOption('thresholdSpacing', event.currentTarget.valueAsNumber)} />
              </label>

            </>;
          })()}
          {active.effect === 'dither' && ditherControls(active.effectAlgorithm ?? 'bayer', active.cutoff ?? 150, active.options,
            algorithm => applyEffect('dither', active.cutoff ?? 150, active.options, algorithm), cutoff => applyEffect('dither', cutoff))}
          {active.effect === 'outline' && <>
            <label className="check"><input type="checkbox" checked={(active.options?.secondContour ?? 0) >= .5} onChange={event => updateOption('secondContour', Number(event.currentTarget.checked))} /> Second threshold</label>
            {(active.options?.secondContour ?? 0) >= .5 && effectSlider('secondCutoff', 'Second brightness cutoff')}
          </>}
          {active.effect === 'cross-hatch' && <>
            <div role="group" aria-labelledby="hatch-settings-title">
              <h4 id="hatch-settings-title">Global cross hatch settings</h4>
              <div className="fields">
                {effectSlider('spacing', 'Line spacing (mm)', .1)}
                {effectSlider('dash', 'Dash length (mm)', .25)}
                {!!active.options?.dash && effectSlider('gap', 'Dash gap (mm)', .25)}
              </div>

            </div>
            {hatchLayerControls(active.id, active.options ?? effectOptions(), options => applyEffect('cross-hatch', active.cutoff ?? 150, options))}
          </>}
          {activeDrawing?.rasterError ? <p className="hint" role="status">{activeDrawing.rasterError}</p>
            : activeDrawing?.source.length === 0 && <p className="hint" role="status">No strokes for this image. Try a different effect or cutoff.</p>}
        </section>}
        {active?.dxfUnit && <section aria-labelledby="dxf-title">
          <h3 id="dxf-title">DXF</h3>
          <label>Unit<select value={active.dxfUnit} onChange={event => {
            const dxfUnit = event.currentTarget.value as DxfUnit;
            const ratio = dxfUnits[dxfUnit] / dxfUnits[active.dxfUnit!];
            const crop = active.crop;
            updateSelected({ dxfUnit, paths: transform(active.paths, 0, 0, ratio, 0), crop: crop && {
              left: crop.left * ratio, right: crop.right * ratio, top: crop.top * ratio, bottom: crop.bottom * ratio,
            } });
          }}>{Object.keys(dxfUnits).map(unit => <option key={unit}>{unit}</option>)}</select></label>
        </section>}
        <h3>Placement</h3>
        {active && <div className="fields">{([
          ['x', 'Center X (mm)', 1], ['y', 'Center Y (mm)', 1], ['scale', active.text === undefined ? 'Scale (%)' : 'Font size (mm)', active.text === undefined ? 100 : defaultFontSize], ['angle', 'Rotation (°)', 180 / Math.PI],
        ] as const).map(([key, label, factor]) => <label key={key}>{label}<input type="number" step="any" disabled={key === 'scale' && activeHandwriting} value={Number.isFinite(active[key]) ? Number((active[key] * factor).toFixed(3)) : ''}
          onChange={event => {
            const value = event.currentTarget.valueAsNumber / factor;
            if (Number.isFinite(value) && (key !== 'scale' || value > 0)) updateSelected({ [key]: value });
          }} /></label>)}</div>}
        {active?.crop && <button type="button" className="secondary offsets" onClick={() => updateSelected({ crop: undefined })}>Reset crop</button>}
        {!active && <p className="hint">Select or import artwork to adjust its placement.</p>}
        </section>
        </div>
        <div className="export-panel">
        {(plotError || exportError) && <p className="hint" role="status">{plotError ?? exportError}</p>}
        <div className="export-split" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setExportMenu(false); }} onKeyDown={event => { if (event.key === 'Escape') setExportMenu(false); }}>
          <button disabled={seconds === undefined || exporting} onClick={download}>{exporting ? 'Generating G-code…' : 'Download G-code'}</button>
          <button type="button" className="export-toggle" aria-label="More download options" aria-expanded={exportMenu} aria-controls="project-export" onClick={() => setExportMenu(open => !open)}>▾</button>
          {exportMenu && <div id="project-export" className="export-options">
            <button type="button" className="secondary" disabled={!allPaths.length || !!tracing || !!queuedTraces.current.size || fillPending || stlPending || !!stlError || drawings.some(drawing => drawing.rasterError || drawing.fillError || (drawing.item.id === traceError?.id && drawing.item.traced))} onClick={() => { setExportMenu(false); void downloadSvg(allPaths, 'plotzilla.svg'); }}>Download SVG</button>
            <button type="button" className="secondary" disabled={packingProject || !!tracing} onClick={() => void downloadProject()}>Download Plotzilla Project</button>
          </div>}
        </div>
        </div>
      </aside>
    </main>
    <dialog ref={aboutDialog} className="about-dialog" aria-labelledby="about-title" closedby="any">
      <img className="about-splash" src={new URL('../logo/plotzilla-splash.png', import.meta.url).href} alt="Plotzilla" />
      <div className="about-body">
        <p className="eyebrow">VERSION {version}</p>
        <h2 id="about-title">Thank you for using Plotzilla</h2>
        <nav className="about-links" aria-label="Plotzilla links">
          <a href="https://philippraven.com" target="_blank" rel="noopener noreferrer">philippraven.com</a>
          <a href="https://github.com/GrafKnusprig/plotzilla" target="_blank" rel="noopener noreferrer">GitHub repository</a>
        </nav>
        <form method="dialog"><button className="secondary" autoFocus>Close</button></form>
      </div>
    </dialog>
    <dialog ref={projectDialog} className="project-dialog" aria-labelledby="load-project-title" onClose={() => setProject(undefined)}>
      <h2 id="load-project-title">Loading a project wipes the current workspace</h2>
      <div className="tools">
        <button type="button" className="secondary" autoFocus onClick={() => projectDialog.current?.close()}>Cancel</button>
        <button type="button" onClick={loadProject}>Load</button>
      </div>
    </dialog>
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
