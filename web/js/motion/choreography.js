// choreography.js: a scripted sequence of body-part movements for the
// SIMULATED demo and for end-to-end tests of the motion engine.

import { NEUTRAL, HAND_PRESETS } from './synthetic-pose.js';

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** 0 -> 1 -> 0 over duration T, rising and falling in `edge` seconds. */
const bump = (u, T, edge = 0.8) => Math.min(smooth(u / edge), smooth((T - u) / edge));

const osc = (u, hz, phase = 0) => Math.sin(2 * Math.PI * hz * u + phase);

const relaxed = { L: HAND_PRESETS.relaxed, R: HAND_PRESETS.relaxed };

/** Each move: label, duration (s), pose(u) -> partial params, optional hands(u). */
export const DEMO_MOVES = Object.freeze([
  { label: 'Standing still', duration: 2.5, pose: () => ({}) },
  {
    label: 'Right arm: raise forward', duration: 3.2,
    pose: (u) => ({ shoulderFlexR: 150 * bump(u, 3.2, 1.1), elbowR: 8 + 6 * bump(u, 3.2, 1.1) }),
  },
  {
    label: 'Right hand: wave', duration: 4.4,
    pose: (u) => {
      const b = bump(u, 4.4, 0.8);
      return {
        shoulderAbdR: 8 + 77 * b, shoulderRotR: 85 * b,
        elbowR: 8 + (80 + 28 * osc(u, 2.1)) * b, headYaw: 10 * b,
      };
    },
  },
  {
    label: 'Left elbow: biceps curls', duration: 4.4,
    pose: (u) => ({ elbowL: 10 + 120 * Math.max(bump(u, 2.2, 0.8), bump(u - 2.2, 2.2, 0.8)), shoulderFlexL: 8 }),
    hands: () => ({ L: HAND_PRESETS.fist, R: HAND_PRESETS.relaxed }),
  },
  {
    label: 'Squat', duration: 4.2,
    pose: (u) => {
      const b = bump(u, 4.2, 1.3);
      return {
        hipFlexL: 88 * b, hipFlexR: 88 * b, kneeL: 2 + 105 * b, kneeR: 2 + 105 * b,
        ankleL: 28 * b, ankleR: 28 * b, lean: 28 * b,
        shoulderFlexL: 85 * b, shoulderFlexR: 85 * b, elbowL: 8 + 10 * b, elbowR: 8 + 10 * b,
      };
    },
  },
  {
    label: 'Knee lifts', duration: 4.4,
    pose: (u) => {
      const l = bump(u, 2.2, 0.7), r = bump(u - 2.2, 2.2, 0.7);
      return {
        hipFlexL: 85 * l, kneeL: 2 + 95 * l, ankleL: -15 * l,
        hipFlexR: 85 * r, kneeR: 2 + 95 * r, ankleR: -15 * r,
        shoulderFlexL: 25 * r - 15 * l, shoulderFlexR: 25 * l - 15 * r, elbowL: 8 + 50 * (l + r), elbowR: 8 + 50 * (l + r),
      };
    },
  },
  {
    label: 'Head: look left, then right', duration: 4.2,
    pose: (u) => ({ headYaw: 55 * osc(u, 1 / 4.2) * bump(u, 4.2, 0.4) }),
  },
  {
    label: 'Head: nod', duration: 2.6,
    pose: (u) => ({ headPitch: (-6 + 16 * osc(u, 1.5)) * bump(u, 2.6, 0.4) }),
  },
  {
    label: 'Torso: twist', duration: 4.2,
    pose: (u) => {
      const b = bump(u, 4.2, 0.6);
      return { twist: 38 * osc(u, 1 / 4.2) * b, shoulderAbdL: 8 + 37 * b, shoulderAbdR: 8 + 37 * b, elbowL: 8 + 70 * b, elbowR: 8 + 70 * b };
    },
  },
  {
    label: 'T-pose', duration: 3.4,
    pose: (u) => {
      const b = bump(u, 3.4, 1);
      return { shoulderAbdL: 8 + 82 * b, shoulderAbdR: 8 + 82 * b, elbowL: 8 - 8 * b, elbowR: 8 - 8 * b };
    },
    hands: () => ({ L: HAND_PRESETS.open, R: HAND_PRESETS.open }),
  },
  {
    label: 'Right hand: finger shapes', duration: 7,
    pose: (u) => {
      const b = bump(u, 7, 0.8);
      return { shoulderFlexR: 25 * b, shoulderAbdR: 8 + 4 * b, elbowR: 8 + 92 * b };
    },
    hands: (u) => {
      const seq = [HAND_PRESETS.open, HAND_PRESETS.fist, HAND_PRESETS.point, HAND_PRESETS.victory, HAND_PRESETS.thumbsUp];
      const i = Math.min(seq.length - 1, Math.max(0, Math.floor((u - 0.8) / 1.1)));
      return { L: HAND_PRESETS.relaxed, R: seq[i] };
    },
  },
  {
    label: 'Lean left, then right', duration: 4.2,
    pose: (u) => ({ side: 22 * osc(u, 1 / 4.2) * bump(u, 4.2, 0.5) }),
  },
  {
    label: 'Clapping', duration: 3.6,
    pose: (u) => {
      const b = bump(u, 3.6, 0.6);
      const together = (1 + osc(u, 1.4, -Math.PI / 2)) / 2; // 0 apart .. 1 together
      return {
        shoulderFlexL: 65 * b, shoulderFlexR: 65 * b,
        shoulderAbdL: (8 + 45 - 55 * together) * b, shoulderAbdR: (8 + 45 - 55 * together) * b,
        shoulderRotL: -65 * together * b, shoulderRotR: -65 * together * b,
        elbowL: 8 + 55 * b, elbowR: 8 + 55 * b,
      };
    },
    hands: () => ({ L: HAND_PRESETS.open, R: HAND_PRESETS.open }),
  },
]);

const BLEND = 0.45; // seconds to blend out of the previous move

export class Choreography {
  constructor(moves = DEMO_MOVES) {
    this.moves = moves;
    this.total = moves.reduce((a, m) => a + m.duration, 0);
  }

  /** Params at time t (seconds, loops). */
  sample(t) {
    let u = ((t % this.total) + this.total) % this.total;
    let i = 0;
    while (u >= this.moves[i].duration) { u -= this.moves[i].duration; i++; }
    const move = this.moves[i];
    const params = { ...NEUTRAL, ...move.pose(u) };
    // Gentle breathing so a still body is not perfectly frozen.
    params.lean += 0.6 * Math.sin(t * 1.6);
    params.offsetX = 0.04 * Math.sin(t * 0.21);
    if (u < BLEND) {
      const prev = this.moves[(i - 1 + this.moves.length) % this.moves.length];
      const from = { ...NEUTRAL, ...prev.pose(prev.duration) };
      const k = smooth(u / BLEND);
      for (const key of Object.keys(from)) {
        if (typeof from[key] === 'number') params[key] = from[key] + (params[key] - from[key]) * k;
      }
    }
    const hands = move.hands ? move.hands(u) : relaxed;
    return { params, hands, label: move.label, index: i, u };
  }
}
