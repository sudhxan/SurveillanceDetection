// simulator.js: synthetic WiFi channel for running the app without a Mac
// radio (npm run simulate). Everything it produces is flagged `simulated`
// end to end, and the HUD labels it SIMULATED.
//
// Scenario loop: quiet room -> someone walks through -> quiet -> fidgeting.

const SCENARIO = [
  { kind: 'quiet', secs: 20 },
  { kind: 'walking', secs: 22, cadence: 1.7 },
  { kind: 'quiet', secs: 12 },
  { kind: 'motion', secs: 16 },
];
const TOTAL = SCENARIO.reduce((a, s) => a + s.secs, 0);

export const SIM_META = Object.freeze({
  type: 'meta', band: '5 GHz', channel: 36, widthMHz: 80, simulated: true,
});

function phaseAt(t) {
  let u = t % TOTAL;
  for (const s of SCENARIO) {
    if (u < s.secs) return { ...s, u };
    u -= s.secs;
  }
  return SCENARIO[0];
}

/**
 * Start emitting samples.
 * @param {{ onSample: (s) => void, onRtt: (t, ms) => void }} sinks
 * @returns {() => void} stop function
 */
export function startSimulator({ onSample, onRtt }) {
  const t0 = Date.now() / 1000;
  let burstUntil = 0, burstVal = 0, n = 0;
  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 0.8;

  const rssiTimer = setInterval(() => {
    const now = Date.now() / 1000;
    const t = now - t0;
    const p = phaseAt(t);
    let rssi = -61 + 0.5 * Math.sin(t * 0.04) + gauss() * 0.6;
    if (p.kind === 'walking') {
      const env = Math.min(1, p.u / 2, (p.secs - p.u) / 2); // fade in/out as they approach
      rssi += env * (3 * Math.sin(2 * Math.PI * p.cadence * t) + 1.1 * Math.sin(Math.PI * p.cadence * t + 1));
    } else if (p.kind === 'motion') {
      if (t > burstUntil && Math.random() < 0.06) { burstUntil = t + 0.3 + Math.random() * 0.8; burstVal = (Math.random() - 0.5) * 9; }
      if (t < burstUntil) rssi += burstVal + gauss() * 2;
    }
    onSample({ type: 'sample', t: now, rssi: Math.round(rssi), noise: -92, rate: 864, seq: n++ });
  }, 50);

  const rttTimer = setInterval(() => {
    const now = Date.now() / 1000;
    const busy = phaseAt(now - t0).kind !== 'quiet';
    onRtt(now, 3 + Math.random() * (busy ? 9 : 1.5));
  }, 200);

  return () => {
    clearInterval(rssiTimer);
    clearInterval(rttTimer);
  };
}
