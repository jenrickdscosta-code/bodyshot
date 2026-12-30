import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colourBin, identify } from '../identify.js';

const wear = colour => { const h = new Array(16).fill(0); h[colourBin(...colour)] = 1; return { top: h, bottom: null }; };
const RED = wear([200, 30, 30]), BLUE = wear([30, 60, 200]), GREEN = wear([30, 180, 60]);

test('names the scanned player and ignores a stranger', () => {
  assert.deepEqual(identify([BLUE, RED], new Map([[2, [RED]]])), [undefined, 2]);
});
test('two people in the same colour are too close to call', () => {
  assert.deepEqual(identify([RED], new Map([[2, [RED]], [3, [RED]]])), [undefined]);
});
test('someone marked as not playing is never a target', () => {
  assert.deepEqual(identify([GREEN], new Map([[2, [RED]], ['nobody', [GREEN]]])), [undefined]);
});
test('front and back can differ', () => {
  assert.deepEqual(identify([GREEN], new Map([[2, [RED, GREEN]]])), [2]);
});
