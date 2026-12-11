// one-euro.js: the 1-Euro filter (Casiez, Roussel, Vogel, CHI 2012).
//
// An adaptive low-pass filter: heavy smoothing when a signal is slow (kills
// landmark jitter while a limb is still) and light smoothing when it is fast
// (no lag when a limb actually moves). That trade-off is exactly what
// per-body-part motion readouts need.

const smoothingFactor = (cutoffHz, dt) => {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dt);
};

export class OneEuroFilter {
  /**
   * @param {object} [o]
   * @param {number} [o.minCutoff=1]  Hz; lower = smoother at rest
   * @param {number} [o.beta=0]       speed coefficient; higher = less lag when moving
   * @param {number} [o.dCutoff=1]    Hz; cutoff for the derivative estimate
   */
  constructor({ minCutoff = 1, beta = 0, dCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  reset() {
    this.x = null;
    this.dx = 0;
    this.t = null;
  }

  /** Filter one sample. t is in seconds. */
  filter(value, t) {
    if (this.x === null || this.t === null || t <= this.t) {
      if (this.x === null) this.x = value;
      this.t = t;
      return this.x;
    }
    const dt = t - this.t;
    this.t = t;
    const rawDx = (value - this.x) / dt;
    this.dx += smoothingFactor(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += smoothingFactor(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

/**
 * 1-Euro filter for 3D points. The cutoff adapts to the point's speed
 * (vector magnitude) so all three axes respond together.
 */
export class OneEuroVec3 {
  constructor({ minCutoff = 1, beta = 0, dCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  reset() {
    this.p = null;
    this.d = { x: 0, y: 0, z: 0 };
    this.t = null;
  }

  /** Filter a point {x, y, z}. Returns a new object. t is in seconds. */
  filter(p, t) {
    if (this.p === null || this.t === null || t <= this.t) {
      if (this.p === null) this.p = { x: p.x, y: p.y, z: p.z };
      this.t = t;
      return { ...this.p };
    }
    const dt = t - this.t;
    this.t = t;
    const ad = smoothingFactor(this.dCutoff, dt);
    const d = this.d;
    d.x += ad * ((p.x - this.p.x) / dt - d.x);
    d.y += ad * ((p.y - this.p.y) / dt - d.y);
    d.z += ad * ((p.z - this.p.z) / dt - d.z);
    const speed = Math.hypot(d.x, d.y, d.z);
    const a = smoothingFactor(this.minCutoff + this.beta * speed, dt);
    this.p.x += a * (p.x - this.p.x);
    this.p.y += a * (p.y - this.p.y);
    this.p.z += a * (p.z - this.p.z);
    return { ...this.p };
  }

  /** Smoothed velocity estimate (units per second). */
  get velocity() {
    return { ...this.d };
  }
}

/** Exponential smoothing toward a target with time constant tau (seconds). */
export const ema = (current, target, dt, tau) => current + (target - current) * (1 - Math.exp(-dt / tau));
