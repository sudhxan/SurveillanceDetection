import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OneEuroFilter, OneEuroVec3 } from '../web/js/core/one-euro.js';
import { OscillationDetector } from '../web/js/motion/gestures.js';
import { rng, gaussian } from './helpers.js';

const std = (xs) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};

test('1-Euro passes a constant signal through unchanged', () => {
  const f = new OneEuroFilter({ minCutoff: 1, beta: 1 });
  for (let i = 0; i < 60; i++) assert.equal(f.filter(5, i / 30), 5);
});

test('1-Euro removes most jitter from a still point', () => {
  const rand = rng(3);
  const f = new OneEuroVec3({ minCutoff: 1, beta: 6, dCutoff: 1.2 });
  const raw = [], out = [];
  for (let i = 0; i < 300; i++) {
    const x = gaussian(rand) * 0.006;
    raw.push(x);
    out.push(f.filter({ x, y: 0, z: 0 }, i / 30).x);
  }
  assert.ok(std(out.slice(30)) < std(raw) / 2.5, `filtered ${std(out)} vs raw ${std(raw)}`);
});

test('1-Euro follows fast motion with little lag', () => {
  const f = new OneEuroVec3({ minCutoff: 1, beta: 6, dCutoff: 1.2 });
  let err = 0;
  for (let i = 0; i < 60; i++) {
    const t = i / 30;
    const x = 1.5 * t; // 1.5 m/s, a brisk hand movement
    err = x - f.filter({ x, y: 0, z: 0 }, t).x;
  }
  assert.ok(err < 0.05, `lag error ${err.toFixed(3)} m`);
});

test('oscillation detector counts only swings above the minimum amplitude', () => {
  const big = new OscillationDetector({ hysteresis: 0.02, minAmplitude: 0.1, window: 2, minReversals: 2 });
  const small = new OscillationDetector({ hysteresis: 0.02, minAmplitude: 0.1, window: 2, minReversals: 2 });
  let bigOn = false, smallOn = false;
  for (let i = 0; i < 60; i++) {
    const t = i / 30;
    bigOn ||= big.push(0.1 * Math.sin(2 * Math.PI * 2 * t), t);
    smallOn ||= small.push(0.03 * Math.sin(2 * Math.PI * 2 * t), t);
  }
  assert.ok(bigOn, 'large oscillation detected');
  assert.ok(!smallOn, 'small oscillation ignored');
});
