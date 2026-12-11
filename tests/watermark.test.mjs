// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../src/js/watermark.js', import.meta.url), 'utf8');
const ctx = {};
vm.runInNewContext(`${src}\nthis.Watermark = Watermark;`, ctx);
const { Watermark } = ctx;

test('top positions use the font size as a number, not as text', () => {
  // The page passes the range input's value, which is a string.
  assert.deepEqual({ ...Watermark.position('top-left', 800, 600, 100, '28') }, { x: 12, y: 40 });
  assert.deepEqual({ ...Watermark.position('top-right', 800, 600, 100, '28') }, { x: 688, y: 40 });
});

test('every position keeps the text on the canvas', () => {
  const [w, h, tw, size] = [640, 480, 200, '48'];
  for (const pos of ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center']) {
    const { x, y } = Watermark.position(pos, w, h, tw, size);
    assert.ok(x >= 0 && x + tw <= w, `${pos}: x=${x}`);
    // textBaseline is 'bottom', so the text spans y - size .. y.
    assert.ok(y - 48 >= 0 && y <= h, `${pos}: y=${y}`);
  }
  assert.deepEqual({ ...Watermark.position('center', w, h, tw, size) }, { x: 220, y: 264 });
  assert.deepEqual({ ...Watermark.position('nonsense', w, h, tw, size) },
    { ...Watermark.position('bottom-right', w, h, tw, size) });
});

test('hex colours', () => {
  assert.deepEqual({ ...Watermark.hexToRgb('#ff8000') }, { r: 255, g: 128, b: 0 });
  assert.deepEqual({ ...Watermark.hexToRgb('#0f8') }, { r: 0, g: 255, b: 136 });
  assert.deepEqual({ ...Watermark.hexToRgb('ABCDEF') }, { r: 171, g: 205, b: 239 });
  for (const bad of ['', null, '#12', '#zzzzzz', '#1234567']) assert.equal(Watermark.hexToRgb(bad), null, String(bad));
});

test('a line too wide for the image is shrunk to fit between the margins', () => {
  assert.equal(Watermark.fitSize('48', 300, 640), 48);          // fits: unchanged
  assert.equal(Watermark.fitSize('48', 1232, 640), 24);          // 48 x 616 / 1232
  assert.equal(Watermark.fitSize(48, 5000, 20), 1);               // never below 1 px
  assert.equal(Watermark.fitSize('', 100, 640), 0);               // no size: left alone
  // the shrunk line, measured again, fits and stays on the canvas in every position
  const size = Watermark.fitSize(48, 1232, 640), tw = 1232 * size / 48;
  for (const pos of ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center']) {
    const { x } = Watermark.position(pos, 640, 480, tw, size);
    assert.ok(x >= 0 && x + tw <= 640, `${pos}: x=${x}`);
  }
});

test('on a short image the size is capped to its height', () => {
  assert.equal(Watermark.fitSize(48, 100, 640, 480), 48);         // plenty of room: unchanged
  assert.equal(Watermark.fitSize('48', 100, 640, 40), 16);        // 40 - 2 x 12
  assert.equal(Watermark.fitSize(48, 100, 640, 10), 1);           // never below 1 px
  assert.equal(Watermark.fitSize(48, 1232, 640), 24);             // no height given: width only
  // the capped line stays inside the image vertically in every position
  const size = Watermark.fitSize(48, 100, 640, 40);
  for (const pos of ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center']) {
    const { y } = Watermark.position(pos, 640, 40, 100, size);
    assert.ok(y - size >= 0 && y <= 40, `${pos}: y=${y}`);
  }
});
