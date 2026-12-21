import test from 'node:test';
import assert from 'node:assert/strict';
import { bounds } from './plot.ts';
import { fitTextBox, textPaths, wrapText } from './text.ts';
import { generateHandwriting, handwritingPaths, HandwritingUnavailable, installHandwriting } from './handwriting.ts';

test('drafting text has constant character advance and supports newlines', () => {
  const width = text => { const box = bounds(textPaths(text)); return box.right - box.left; };
  assert.ok(Math.abs(width('A A') - width('AIA')) < 1e-9);
  assert.ok(Math.abs(width('A A') - width('AA') - (width('AA') - width('A'))) < 1e-9);
  const box = bounds(textPaths('A\nA'));
  assert.ok(box.top - box.bottom > 10);
  assert.deepEqual(textPaths(' \n'), []);
});

test('printable ASCII maps to finite pen strokes; unsupported characters use a question mark', () => {
  for (let code = 33; code <= 126; code++) {
    const paths = textPaths(String.fromCharCode(code));
    assert.ok(paths.length && paths.every(path => path.length >= 2 && path.flat().every(Number.isFinite)), String.fromCharCode(code));
  }
  assert.deepEqual(textPaths('ä'), textPaths('?'));
});

test('drafting text aligns per line and retains intervening blank lines', () => {
  const rows = alignment => {
    const paths = textPaths('AA\n\nA', alignment);
    const middle = (bounds(paths).top + bounds(paths).bottom) / 2;
    return [bounds(paths.filter(path => path[0][1] > middle)), bounds(paths.filter(path => path[0][1] < middle))];
  };
  const [leftTop, leftBottom] = rows('Left');
  assert.equal(leftTop.left, leftBottom.left);
  assert.ok(leftTop.bottom - leftBottom.top > 10);
  const [rightTop, rightBottom] = rows('Right');
  assert.equal(rightTop.right, rightBottom.right);
  const [centerTop, centerBottom] = rows('Center');
  assert.ok(Math.abs(centerTop.left + centerTop.right - centerBottom.left - centerBottom.right) < 1e-9);
});

test('word wrap uses the physical font size and preserves manual breaks', () => {
  const text = 'AA BB\n\nC';
  assert.equal(wrapText(text, 40, 5), text);
  assert.equal(wrapText(text, 40, 10), 'AA\nBB\n\nC');
  assert.equal(wrapText('Longword', 1, 5), 'Longword');
});

test('box size aligns strokes to the top edge and detects overflow without clipping', () => {
  const paths = textPaths('AA\nAA');
  const left = fitTextBox(paths, 40, 30, 'Left');
  const right = fitTextBox(paths, 40, 30, 'Right');
  assert.equal(left.overflow, false);
  assert.equal(bounds(left.paths).left, -20);
  assert.equal(bounds(left.paths).top, 15);
  assert.equal(bounds(right.paths).right, 20);
  const small = fitTextBox(paths, 40, 5, 'Left');
  assert.equal(small.overflow, true);
  assert.equal(small.paths.length, paths.length);
});

test('local handwriting requests carry the style and preserve explicit blank lines', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:8787/handwriting');
    assert.deepEqual(JSON.parse(options.body), { lines: ['Hi', '', 'A'], style: 9 });
    return Response.json({ lines: ['M0 0 M10 10 L30 10', '', 'M20 20 L30 20'] });
  });
  const lines = await generateHandwriting('Hi\r\n\r\nA', 9);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1], []);
  assert.equal(lines[0].length, 1);
  const [first, last] = handwritingPaths(lines, 'Right');
  assert.ok(Math.abs(first[1][0] - last[1][0]) < 1e-9);
  assert.ok(Math.abs(first[0][1] - last[0][1] - 16.8) < 1e-9);
});

test('a missing handwriting bridge can be installed from the local dev server', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'http://127.0.0.1:8787/handwriting') throw new TypeError('Connection refused');
    assert.equal(url, '/__plotzilla/handwriting/install');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['X-Plotzilla-Action'], 'install-handwriting');
    return Response.json({ ready: true });
  });
  await assert.rejects(generateHandwriting('Hi', 9), HandwritingUnavailable);
  await installHandwriting();
});
