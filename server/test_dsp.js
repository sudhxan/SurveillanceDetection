// test_dsp.js — synthetic-signal validation of the SensingEngine.
// Run: node server/test_dsp.js
import { SensingEngine } from './dsp.js';

function quantize(v) { return Math.round(v); } // radio reports whole dB

function run(name, genFn, seconds, expectState, expectCadence = null) {
  const e = new SensingEngine();
  e.calibrationSecs = 5;
  const fs = 20;
  let t = 0;
  let last = null;
  const states = {};
  for (let i = 0; i < seconds * fs; i++) {
    t = i / fs;
    e.addSample({ t, rssi: quantize(genFn(t)), noise: -92, rate: 864 });
    if (i % Math.round(fs / 8) === 0 && t > 1) {
      last = e.tick();
      if (t > seconds * 0.6) states[last.state] = (states[last.state] || 0) + 1; // judge late window
    }
  }
  const dominant = Object.entries(states).sort((a, b) => b[1] - a[1])[0]?.[0];
  const pass = dominant === expectState &&
    (expectCadence === null || Math.abs(last.cadenceHz - expectCadence) < 0.3);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}: dominant=${dominant} (want ${expectState})` +
    (expectCadence !== null ? ` cadence=${last.cadenceHz?.toFixed(2)} (want ~${expectCadence})` : '') +
    ` lateStates=${JSON.stringify(states)}`);
  return pass;
}

let ok = true;

// 1. Quiet channel: small slow drift + 1dB quantization flicker -> IDLE
ok &= run('quiet channel', (t) =>
  -62 + 0.4 * Math.sin(t * 0.05) + (Math.random() - 0.5) * 0.8, 40, 'idle');

// 2. Walking at 1.8 steps/s: periodic multipath swing (~3dB) + noise -> WALKING @1.8
ok &= run('walking 1.8Hz', (t) => {
  const base = -62 + 0.4 * Math.sin(t * 0.05) + (Math.random() - 0.5) * 0.8;
  if (t < 12) return base; // quiet first so baseline settles
  return base + 3.0 * Math.sin(2 * Math.PI * 1.8 * t) + 1.2 * Math.sin(2 * Math.PI * 0.9 * t + 1);
}, 45, 'walking', 1.8);

// 3. Aperiodic disturbance bursts (arm movement, fidgeting) -> MOTION not WALKING
let burstUntil = 0, burstVal = 0;
ok &= run('aperiodic motion', (t) => {
  const base = -62 + (Math.random() - 0.5) * 0.8;
  if (t < 12) return base;
  if (t > burstUntil && Math.random() < 0.06) { burstUntil = t + 0.3 + Math.random() * 0.8; burstVal = (Math.random() - 0.5) * 9; }
  return base + (t < burstUntil ? burstVal + (Math.random() - 0.5) * 3 : 0);
}, 45, 'motion');

// 4. Slow cadence walking 1.0 steps/s -> WALKING @1.0
ok &= run('walking 1.0Hz', (t) => {
  const base = -62 + (Math.random() - 0.5) * 0.8;
  if (t < 12) return base;
  return base + 2.6 * Math.sin(2 * Math.PI * 1.0 * t);
}, 45, 'walking', 1.0);

process.exit(ok ? 0 : 1);
