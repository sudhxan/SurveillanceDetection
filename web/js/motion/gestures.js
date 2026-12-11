// gestures.js: whole-body gestures recognized from the engine's joint state.
//
// Each gesture is a raw boolean test plus debounce (it must hold for `minOn`
// seconds to start and be absent for `minOff` seconds to end), so a single
// noisy frame can never fire or cancel a gesture. Rhythmic gestures (waving,
// nodding, head shaking) use an oscillation detector that counts direction
// reversals of a sufficient amplitude inside a sliding time window.

import { P } from './landmarks.js';
import { sub, toLocal, dist } from '../core/vec3.js';

/** Counts amplitude-qualified direction reversals of a 1-D signal. */
export class OscillationDetector {
  /**
   * @param {object} o
   * @param {number} o.hysteresis   change needed to call a turn (signal units)
   * @param {number} o.minAmplitude swing between turns that counts as a cycle
   * @param {number} [o.window=1.6] seconds a reversal stays counted
   * @param {number} [o.minReversals=2]
   */
  constructor({ hysteresis, minAmplitude, window = 1.6, minReversals = 2 }) {
    this.h = hysteresis;
    this.minAmp = minAmplitude;
    this.window = window;
    this.minReversals = minReversals;
    this.reset();
  }

  reset() {
    this.dir = 0;
    this.ext = null;
    this.lo = null;
    this.hi = null;
    this.lastPeak = null;
    this.reversals = [];
  }

  /** Feed a sample; returns true while the signal is oscillating. */
  push(v, t) {
    if (this.ext === null) {
      this.ext = this.lo = this.hi = v;
    } else if (this.dir === 0) {
      this.lo = Math.min(this.lo, v);
      this.hi = Math.max(this.hi, v);
      if (v - this.lo > this.h) { this.dir = 1; this.lastPeak = this.lo; this.ext = v; }
      else if (this.hi - v > this.h) { this.dir = -1; this.lastPeak = this.hi; this.ext = v; }
    } else if (this.dir === 1) {
      if (v > this.ext) this.ext = v;
      else if (this.ext - v > this.h) { this.turn(t); this.dir = -1; this.ext = v; }
    } else if (v < this.ext) {
      this.ext = v;
    } else if (v - this.ext > this.h) {
      this.turn(t);
      this.dir = 1;
      this.ext = v;
    }
    while (this.reversals.length && t - this.reversals[0] > this.window) this.reversals.shift();
    return this.reversals.length >= this.minReversals;
  }

  turn(t) {
    if (Math.abs(this.ext - this.lastPeak) >= this.minAmp) this.reversals.push(t);
    this.lastPeak = this.ext;
  }
}

const vis = (s, ...idx) => Math.min(...idx.map((i) => s.visibility[i] ?? 0));
const j = (s, id) => s.joints[id];
const ok = (s, id) => s.joints[id]?.visible;

const above = (s, a, b, margin = 0) => s.landmarks[a].y > s.landmarks[b].y + margin;

function handRaised(s, side) {
  const w = P[`wrist${side}`];
  return vis(s, w, P.nose) > 0.5 && above(s, w, P.nose, 0.03);
}

/** Gesture definitions. `test` returns the raw (undebounced) condition. */
const GESTURES = [
  { id: 'bothHandsUp', label: 'Both hands up', minOn: 0.25, minOff: 0.3,
    test: (s) => handRaised(s, 'L') && handRaised(s, 'R'), suppresses: ['handUpL', 'handUpR'] },
  { id: 'handUpL', label: 'Left hand raised', minOn: 0.25, minOff: 0.3, test: (s) => handRaised(s, 'L') },
  { id: 'handUpR', label: 'Right hand raised', minOn: 0.25, minOff: 0.3, test: (s) => handRaised(s, 'R') },
  { id: 'waveL', label: 'Left hand waving', minOn: 0, minOff: 0.6, test: (s, c) => c.waving.L },
  { id: 'waveR', label: 'Right hand waving', minOn: 0, minOff: 0.6, test: (s, c) => c.waving.R },
  { id: 'squat', label: 'Squat', minOn: 0.25, minOff: 0.3,
    detail: (s) => `knees ${Math.round((j(s, 'kneeL').value + j(s, 'kneeR').value) / 2)}°`,
    test: (s) => ['kneeL', 'kneeR', 'hipL', 'hipR'].every((id) => ok(s, id)) &&
      j(s, 'kneeL').angles.flexion > 70 && j(s, 'kneeR').angles.flexion > 70 &&
      j(s, 'hipL').angles.flexion > 45 && j(s, 'hipR').angles.flexion > 45 },
  ...['L', 'R'].map((side) => {
    const other = side === 'L' ? 'R' : 'L';
    return {
      id: `kneeLift${side}`, label: `${side === 'L' ? 'Left' : 'Right'} knee lift`, minOn: 0.2, minOff: 0.3,
      detail: (s) => `hip ${Math.round(j(s, `hip${side}`).angles.flexion)}°`,
      test: (s) => ok(s, `hip${side}`) && ok(s, `knee${other}`) &&
        j(s, `hip${side}`).angles.flexion > 55 && j(s, `knee${other}`).angles.flexion < 30,
    };
  }),
  { id: 'tPose', label: 'T-pose', minOn: 0.4, minOff: 0.3,
    test: (s) => ['shoulderL', 'shoulderR', 'elbowL', 'elbowR'].every((id) => ok(s, id)) &&
      ['L', 'R'].every((side) => {
        const sh = j(s, `shoulder${side}`).angles;
        return sh.elevation > 70 && sh.elevation < 115 && sh.abduction > 60 &&
          j(s, `elbow${side}`).angles.flexion < 30;
      }) },
  { id: 'headTurnL', label: 'Head turned left', minOn: 0.2, minOff: 0.25,
    test: (s) => ok(s, 'neck') && j(s, 'neck').angles.yaw > 30 },
  { id: 'headTurnR', label: 'Head turned right', minOn: 0.2, minOff: 0.25,
    test: (s) => ok(s, 'neck') && j(s, 'neck').angles.yaw < -30 },
  { id: 'nod', label: 'Nodding', minOn: 0, minOff: 0.6, test: (s, c) => c.nodding },
  { id: 'headShake', label: 'Shaking head', minOn: 0, minOff: 0.6, test: (s, c) => c.shaking },
  { id: 'leanForward', label: 'Leaning forward', minOn: 0.3, minOff: 0.3,
    test: (s) => ok(s, 'trunk') && j(s, 'trunk').angles.lean > 25 },
  { id: 'leanLeft', label: 'Leaning left', minOn: 0.3, minOff: 0.3,
    test: (s) => ok(s, 'trunk') && j(s, 'trunk').angles.side > 15 },
  { id: 'leanRight', label: 'Leaning right', minOn: 0.3, minOff: 0.3,
    test: (s) => ok(s, 'trunk') && j(s, 'trunk').angles.side < -15 },
];

export const GESTURE_LABELS = Object.freeze(Object.fromEntries(GESTURES.map((g) => [g.id, g.label])));

export class GestureDetector {
  constructor() {
    this.state = new Map(GESTURES.map((g) => [g.id, { active: false, since: null, raw: false }]));
    this.waveOsc = {
      L: new OscillationDetector({ hysteresis: 0.03, minAmplitude: 0.07, window: 1.8, minReversals: 2 }),
      R: new OscillationDetector({ hysteresis: 0.03, minAmplitude: 0.07, window: 1.8, minReversals: 2 }),
    };
    this.nodOsc = new OscillationDetector({ hysteresis: 5, minAmplitude: 10, window: 1.6, minReversals: 2 });
    this.shakeOsc = new OscillationDetector({ hysteresis: 7, minAmplitude: 16, window: 1.6, minReversals: 2 });
    this.clapCooldownUntil = 0;
    this.wristGap = []; // recent {t, gap} for clap detection
  }

  /**
   * @param {object} s  track state from the motion engine
   * @param {number} t  seconds
   * @returns {{ events: object[], active: {id, label}[] }}
   */
  update(s, t) {
    const ctx = { waving: { L: false, R: false }, nodding: false, shaking: false };
    const L = s.landmarks;

    for (const side of ['L', 'R']) {
      const w = P[`wrist${side}`], e = P[`elbow${side}`], sh = P[`shoulder${side}`];
      const osc = this.waveOsc[side];
      if (vis(s, w, e, sh) > 0.5 && L[w].y > L[sh].y) {
        const lateral = toLocal(s.frames.chest, sub(L[w], L[e])).x;
        const armMoving = s.joints[`elbow${side}`].moving || s.joints[`shoulder${side}`].moving;
        ctx.waving[side] = osc.push(lateral, t) && armMoving;
      } else {
        osc.reset();
      }
    }
    if (ok(s, 'neck')) {
      // Only a head that is actually moving can nod or shake; landmark jitter
      // on a still head must not count as tiny oscillations.
      const moving = j(s, 'neck').moving;
      ctx.nodding = this.nodOsc.push(j(s, 'neck').angles.pitch, t) && moving;
      ctx.shaking = this.shakeOsc.push(j(s, 'neck').angles.yaw, t) && moving;
    } else {
      this.nodOsc.reset();
      this.shakeOsc.reset();
    }

    const events = [];
    const suppressed = new Set();
    for (const g of GESTURES) {
      const st = this.state.get(g.id);
      const raw = !!g.test(s, ctx);
      if (raw !== st.raw) { st.raw = raw; st.since = t; }
      const held = t - (st.since ?? t);
      if (!st.active && raw && held >= g.minOn) {
        st.active = true;
        if (!suppressed.has(g.id)) {
          events.push({ type: 'gesture', id: g.id, text: g.label, detail: g.detail ? g.detail(s) : '' });
        }
        for (const id of g.suppresses ?? []) suppressed.add(id);
      } else if (st.active && !raw && held >= g.minOff) {
        st.active = false;
      }
      if (st.active) for (const id of g.suppresses ?? []) suppressed.add(id);
    }

    const clap = this.detectClap(s, t);
    if (clap) events.push(clap);

    const active = GESTURES
      .filter((g) => this.state.get(g.id).active && !suppressed.has(g.id))
      .map((g) => ({ id: g.id, label: g.label }));
    return { events, active };
  }

  /** Clap: wrists come together fast after being at least shoulder-width apart. */
  detectClap(s, t) {
    if (vis(s, P.wristL, P.wristR, P.shoulderL, P.shoulderR) < 0.5) return null;
    const L = s.landmarks;
    const shoulderW = Math.max(0.2, dist(L[P.shoulderL], L[P.shoulderR]));
    const gap = dist(L[P.wristL], L[P.wristR]) / shoulderW;
    this.wristGap.push({ t, gap });
    while (this.wristGap.length && t - this.wristGap[0].t > 0.6) this.wristGap.shift();
    if (t < this.clapCooldownUntil || gap > 0.35) return null;
    const wasApart = this.wristGap.some((g) => g.gap > 0.7);
    if (!wasApart) return null;
    this.clapCooldownUntil = t + 0.4;
    this.wristGap.length = 0;
    return { type: 'gesture', id: 'clap', text: 'Clap', detail: '' };
  }
}
