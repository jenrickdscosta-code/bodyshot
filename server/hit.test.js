import test from 'node:test';
import assert from 'node:assert/strict';
import { hitTest } from '../hit.js';

// Build a 33-point MediaPipe-style pose in a 1000x1000 frame (width = 100px).
function makePose(overrides = {}) {
  const pose = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  pose[0] = { x: 0.5, y: 0.24, visibility: 1 }; // nose
  pose[11] = { x: 0.45, y: 0.3, visibility: 1 }; // left shoulder
  pose[12] = { x: 0.55, y: 0.3, visibility: 1 }; // right shoulder
  pose[23] = { x: 0.46, y: 0.44, visibility: 1 }; // left hip
  pose[24] = { x: 0.54, y: 0.44, visibility: 1 }; // right hip
  for (const [k, v] of Object.entries(overrides)) pose[Number(k)] = v;
  return pose;
}

test('visible nose counts as headshot', () => {
  assert.equal(hitTest({ x: 500, y: 240 }, [makePose()], 1000, 1000), 'head');
});

test('phone or tablet blocking the entire face still counts as headshot', () => {
  const blocked = makePose({ 0: { x: 0.5, y: 0.24, visibility: 0.1 } });
  assert.equal(hitTest({ x: 500, y: 245 }, [blocked], 1000, 1000), 'head');
  assert.equal(hitTest({ x: 500, y: 215 }, [blocked], 1000, 1000), 'head');
  assert.equal(hitTest({ x: 500, y: 280 }, [blocked], 1000, 1000), 'head');
});

test('partially blocked face uses remaining visible head landmarks', () => {
  const partial = makePose({
    0: { x: 0.5, y: 0.24, visibility: 0.1 },
    7: { x: 0.47, y: 0.24, visibility: 0.9 },
    8: { x: 0.53, y: 0.24, visibility: 0.9 },
  });
  assert.equal(hitTest({ x: 500, y: 240 }, [partial], 1000, 1000), 'head');
});

test('chest shot with blocked face still counts as body, and far miss is null', () => {
  const blocked = makePose({ 0: { x: 0.5, y: 0.24, visibility: 0.1 } });
  assert.equal(hitTest({ x: 500, y: 360 }, [blocked], 1000, 1000), 'body');
  assert.equal(hitTest({ x: 500, y: 120 }, [blocked], 1000, 1000), null);
});

test('leaning player with blocked face projects head along torso tilt', () => {
  const leaning = makePose({
    0: { x: 0.5, y: 0.24, visibility: 0.1 },
    11: { x: 0.50, y: 0.30, visibility: 1 },
    12: { x: 0.60, y: 0.30, visibility: 1 },
    23: { x: 0.46, y: 0.44, visibility: 1 },
    24: { x: 0.54, y: 0.44, visibility: 1 },
  });
  // Torso tilts right from (500,440) -> (550,300), so head sits right of 550.
  assert.equal(hitTest({ x: 568, y: 248 }, [leaning], 1000, 1000), 'head');
});
