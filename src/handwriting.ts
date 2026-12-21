import { bounds, type Paths } from './plot.ts';
import { flattenSvgPath } from './svg.ts';
import { layoutLines, textLines, type Alignment } from './text.ts';

export const handwritingStyles = Array.from({ length: 13 }, (_, index) => index);
export class HandwritingUnavailable extends Error {}

export async function installHandwriting() {
  const response = await fetch('/__plotzilla/handwriting/install', {
    method: 'POST', headers: { 'X-Plotzilla-Action': 'install-handwriting' },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ready !== true) {
    throw new Error(result?.error ?? 'Start Plotzilla with run-plotzilla.bat or npm run dev to install handwriting.');
  }
}

export async function generateHandwriting(text: string, style: number): Promise<Paths[]> {
  const lines = textLines(text).map(line => line.trim());
  if (lines.length > 24 || lines.some(line => line.length > 75)) throw new Error('Handwriting supports up to 24 lines of 75 characters each.');
  let response: Response;
  try {
    response = await fetch('http://127.0.0.1:8787/handwriting', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lines, style }), signal: AbortSignal.timeout(90_000),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error('Handwriting generation timed out. Check the bridge terminal.');
    throw new HandwritingUnavailable('The local handwriting bridge isn’t running. Install or start it to convert text.');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Handwriting generation failed.');
  if (!Array.isArray(result.lines) || result.lines.length !== lines.length || result.lines.some((line: unknown) => typeof line !== 'string')) {
    throw new Error('Invalid response from the handwriting bridge.');
  }
  let budget = 100_000;
  const paths = (result.lines as string[]).map(line => {
    const paths = flattenSvgPath(line, '', budget);
    if (!paths.length) return [];
    const { bottom } = bounds(paths);
    budget -= paths.reduce((sum, path) => sum + path.length, 0);
    return paths.map(path => path.map(([x, y]) => [x, bottom - y] as const));
  });
  if (!paths.some(line => line.length)) throw new Error('The model did not produce any drawable strokes.');
  return paths;
}

export function handwritingPaths(lines: Paths[], alignment: Alignment): Paths {
  return layoutLines(lines, alignment, 60, .14);
}
