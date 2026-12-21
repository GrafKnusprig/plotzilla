import { glyphs } from './hershey.ts';
import { bounds, transform, type Paths, type Point } from './plot.ts';

const characters = glyphs.slice(0, 94).map(data => {
  const paths = data.split('M').slice(1).map(stroke => Array.from(stroke.matchAll(/(-?\d+),(-?\d+)/g), ([, x, y]): Point => [Number(x), -Number(y)]));
  const box = bounds(paths);
  return { paths, center: (box.left + box.right) / 2, width: box.right - box.left };
});
const advance = Math.max(...characters.map(glyph => glyph.width)) + 3;
export const defaultFontSize = 5;
export const unsupportedText = /[^\x20-\x7e\n\r\t]/u;

export const alignments = ['Left', 'Center', 'Right'] as const;
export type Alignment = typeof alignments[number];

export function textLines(text: string) {
  return text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
}

export function wrapText(text: string, width: number, fontSize: number): string {
  const glyphWidth = (char: string) => characters[char.codePointAt(0)! - 33]?.width ?? characters[63 - 33].width;
  const fits = (line: string) => {
    const chars = Array.from(line);
    const units = (chars.length - 1) * advance + (glyphWidth(chars[0]) + glyphWidth(chars[chars.length - 1])) / 2;
    return units * fontSize / 21 <= width;
  };
  return textLines(text).flatMap(line => {
    const rows = [''];
    for (const word of line.trim().split(/\s+/)) {
      const current = rows[rows.length - 1];
      if (!current) rows[rows.length - 1] = word;
      else if (fits(`${current} ${word}`)) rows[rows.length - 1] = `${current} ${word}`;
      else rows.push(word);
    }
    return rows;
  }).join('\n');
}

export function layoutLines(lines: readonly Paths[], alignment: Alignment, spacing: number, scale: number): Paths {
  const paths = lines.flatMap((line, row) => {
    if (!line.length) return [];
    const { left, right } = bounds(line);
    const anchor = alignment === 'Right' ? right : alignment === 'Center' ? left + (right - left) / 2 : left;
    return transform(line, -anchor, -row * spacing, 1, 0);
  });
  if (!paths.length) return [];
  const { left, right, bottom, top } = bounds(paths);
  return transform(paths, -(left + right) * scale / 2, -(bottom + top) * scale / 2, scale, 0);
}

export function fitTextBox(paths: Paths, width: number, height: number, alignment: Alignment) {
  if (!paths.length) return { paths, overflow: false };
  const { left, right, bottom, top } = bounds(paths);
  const x = alignment === 'Right' ? width / 2 - right : alignment === 'Center' ? -(left + right) / 2 : -width / 2 - left;
  return {
    paths: transform(paths, x, height / 2 - top, 1, 0),
    overflow: right - left > width + .001 || top - bottom > height + .001,
  };
}

export function textPaths(text: string, alignment: Alignment = 'Left'): Paths {
  const lines = textLines(text).map(line => Array.from(line).flatMap((char, col) => {
    if (char === ' ') return [];
    const glyph = characters[char.codePointAt(0)! - 33] ?? characters[63 - 33];
    return transform(glyph.paths, col * advance - glyph.center, 0, 1, 0);
  }));
  return layoutLines(lines, alignment, 34, defaultFontSize / 21); // 5 mm capital height.
}
