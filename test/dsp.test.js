// Synthetic-signal validation of the WiFi SensingEngine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SensingEngine } from '../server/dsp.js';
import { rng } from './helpers.js';

/** Feed `seconds` of a 20 Hz RSSI signal; return the dominant late-window state. */
function run(genFn, seconds) {
  const e = new SensingEngine();
  e.calibrationSecs = 5;
  const fs = 20;
  let last = null;
  const states = {};
  for (let i = 0; i < seconds * fs; i++) {
    const t = i / fs;
    e.addSample({ t, rssi: Math.round(genFn(t)), noise: -92, rate: 864 }); // radio reports whole dB
    if (i % Math.round(fs / 8) === 0 && t > 1) {
      last = e.tick();
      if (t > seconds * 0.6) states[last.state] = (states[last.state] || 0) + 1;
    }
  }
  const dominant = Object.entries(states).sort((a, b) => b[1] - a[1])[0]?.[0];
  return { dominant, last, states };
}

test('quiet channel reads as idle', () => {
  const r = rng(11);
  const { dominant, states } = run((t) => -62 + 0.4 * Math.sin(t * 0.05) + (r() - 0.5) * 0.8, 40);
  assert.equal(dominant, 'idle', JSON.stringify(states));
});

test('walking at 1.8 steps/s is detected with its cadence', () => {
  const r = rng(12);
  const { dominant, last, states } = run((t) => {
    const base = -62 + 0.4 * Math.sin(t * 0.05) + (r() - 0.5) * 0.8;
    if (t < 12) return base; // quiet first so the baseline settles
    return base + 3.0 * Math.sin(2 * Math.PI * 1.8 * t) + 1.2 * Math.sin(2 * Math.PI * 0.9 * t + 1);
  }, 45);
  assert.equal(dominant, 'walking', JSON.stringify(states));
  assert.ok(Math.abs(last.cadenceHz - 1.8) < 0.3, `cadence ${last.cadenceHz}`);
});

test('aperiodic bursts read as motion, not walking', () => {
  const r = rng(13);
  let burstUntil = 0, burstVal = 0;
  const { dominant, states } = run((t) => {
    const base = -62 + (r() - 0.5) * 0.8;
    if (t < 12) return base;
    if (t > burstUntil && r() < 0.06) { burstUntil = t + 0.3 + r() * 0.8; burstVal = (r() - 0.5) * 9; }
    return base + (t < burstUntil ? burstVal + (r() - 0.5) * 3 : 0);
  }, 45);
  assert.equal(dominant, 'motion', JSON.stringify(states));
});

test('slow walking at 1.0 steps/s is detected with its cadence', () => {
  const r = rng(14);
  const { dominant, last, states } = run((t) => {
    const base = -62 + (r() - 0.5) * 0.8;
    if (t < 12) return base;
    return base + 2.6 * Math.sin(2 * Math.PI * 1.0 * t);
  }, 45);
  assert.equal(dominant, 'walking', JSON.stringify(states));
  assert.ok(Math.abs(last.cadenceHz - 1.0) < 0.3, `cadence ${last.cadenceHz}`);
});
