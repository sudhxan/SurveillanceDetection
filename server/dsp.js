// dsp.js — signal-processing pipeline for WiFi human sensing.
//
// Physics: a human body moving inside the router<->laptop propagation field
// perturbs multipath fading. That appears as (a) bursts of RSSI variance and
// (b) for walking, *periodic* fluctuation at step cadence (~0.8-2.6 Hz).
// We track an adaptive quiet baseline, score short-window variance against it,
// and run a windowed FFT over the fluctuation signal to extract cadence.

// ---------- FFT (iterative radix-2, real input) ----------
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
}

function variance(arr) {
  if (arr.length < 2) return 0;
  let m = 0;
  for (const v of arr) m += v;
  m /= arr.length;
  let s = 0;
  for (const v of arr) s += (v - m) * (v - m);
  return s / (arr.length - 1);
}

const STATES = { CALIBRATING: 'calibrating', IDLE: 'idle', MOTION: 'motion', WALKING: 'walking' };

export class SensingEngine {
  constructor({ fsTarget = 16, fftSize = 256 } = {}) {
    this.fsTarget = fsTarget;       // uniform resample rate (Hz)
    this.fftSize = fftSize;         // 256 @ 16Hz = 16s window
    this.samples = [];              // raw {t, rssi, noise, rate}
    this.maxAge = 30;               // seconds of history kept

    // Adaptive quiet baseline of 2s-window variance (dB^2). Seeded
    // pessimistically; converges during CALIBRATING and keeps adapting slowly.
    this.baselineVar = 0.5;
    this.startedAt = null; // anchored to first sample's clock (works for live + replay)
    this.calibrationSecs = 10;

    this.state = STATES.CALIBRATING;
    this.stateSince = this.startedAt;
    this.motionScoreSmooth = 0;
    this.rssiScoreSmooth = 0;       // RSSI-only score: gait evidence gate
    this.gaitStreak = 0;            // consecutive ticks with gait evidence
    this.gaitHoldUntil = 0;         // hysteresis for WALKING
    this.cadenceHz = 0;
    this.cadenceSmooth = 0;

    // RTT jitter channel (filled by server from ping)
    this.rtts = [];                 // {t, ms}

    // CSI channel (optional ESP32 stream)
    this.csiFrames = [];            // {t, motion} pre-reduced per frame
    this.csiActive = false;
  }

  addSample(s) {
    if (this.startedAt === null) {
      this.startedAt = s.t;
      this.stateSince = s.t;
    }
    this.samples.push(s);
    const cutoff = s.t - this.maxAge;
    while (this.samples.length && this.samples[0].t < cutoff) this.samples.shift();
  }

  addRtt(t, ms) {
    this.rtts.push({ t, ms });
    const cutoff = t - this.maxAge;
    while (this.rtts.length && this.rtts[0].t < cutoff) this.rtts.shift();
  }

  // ESP32 CSI frame: amplitudes per subcarrier, optional node id for
  // multi-node meshes (one ESP32 per room -> per-room presence, RuView-style).
  // Reduce to a motion metric: mean absolute delta vs previous frame.
  addCsi(t, amplitudes, node = 'node-1') {
    if (!this.csiNodes) this.csiNodes = new Map();
    let st = this.csiNodes.get(node);
    if (!st) { st = { prev: null, lastT: 0, motionSmooth: 0 }; this.csiNodes.set(node, st); }
    let motion = 0;
    if (st.prev && st.prev.length === amplitudes.length) {
      let sum = 0, ref = 0;
      for (let i = 0; i < amplitudes.length; i++) {
        sum += Math.abs(amplitudes[i] - st.prev[i]);
        ref += Math.abs(st.prev[i]) + 1e-6;
      }
      motion = sum / ref;
    }
    st.prev = amplitudes;
    st.lastT = t;
    st.motionSmooth = 0.8 * st.motionSmooth + 0.2 * motion;
    this.csiFrames.push({ t, motion });
    const cutoff = t - this.maxAge;
    while (this.csiFrames.length && this.csiFrames[0].t < cutoff) this.csiFrames.shift();
  }

  // Uniform-grid resample of RSSI by linear interpolation (FFT needs even spacing).
  resample(durationSec) {
    const n = this.samples.length;
    if (n < 8) return null;
    const tEnd = this.samples[n - 1].t;
    const tStart = tEnd - durationSec;
    if (this.samples[0].t > tStart + 1) return null; // not enough history yet
    const count = Math.round(durationSec * this.fsTarget);
    const out = new Float64Array(count);
    let j = 0;
    for (let i = 0; i < count; i++) {
      const t = tStart + (i / this.fsTarget);
      while (j < n - 2 && this.samples[j + 1].t < t) j++;
      const a = this.samples[Math.max(0, j)], b = this.samples[Math.min(n - 1, j + 1)];
      const span = b.t - a.t;
      const f = span > 1e-9 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 0;
      out[i] = a.rssi + f * (b.rssi - a.rssi);
    }
    return out;
  }

  // Hampel despike (rolling median, 3*MAD gate): removes single-sample radio
  // glitches (rate shifts, scan blips) so they can't masquerade as gait energy.
  // Applied to the FFT input only — the variance channel keeps raw bursts.
  hampel(sig, half = 3) {
    const out = Float64Array.from(sig);
    const win = [];
    for (let i = half; i < sig.length - half; i++) {
      win.length = 0;
      for (let j = i - half; j <= i + half; j++) win.push(sig[j]);
      win.sort((a, b) => a - b);
      const med = win[half];
      const mad = win.map((v) => Math.abs(v - med)).sort((a, b) => a - b)[half] || 1e-9;
      if (Math.abs(sig[i] - med) > 3 * 1.4826 * mad) out[i] = med;
    }
    return out;
  }

  // Spectrum of despiked, detrended, Hann-windowed RSSI. Bins for 0..fs/2.
  spectrum() {
    const dur = this.fftSize / this.fsTarget;
    const raw = this.resample(dur);
    if (!raw) return null;
    const sig = this.hampel(raw);
    const n = this.fftSize;
    const re = new Float64Array(n), im = new Float64Array(n);
    // remove linear trend (slow fading / position drift would smear DC)
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += i; sy += sig[i]; sxx += i * i; sxy += i * sig[i]; }
    const denom = n * sxx - sx * sx;
    const slope = denom !== 0 ? (n * sxy - sx * sy) / denom : 0;
    const intercept = (sy - slope * sx) / n;
    for (let i = 0; i < n; i++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1))); // Hann
      re[i] = (sig[i] - (intercept + slope * i)) * w;
    }
    fft(re, im);
    const half = n / 2;
    const mag = new Float64Array(half);
    for (let i = 0; i < half; i++) mag[i] = Math.hypot(re[i], im[i]) / n;
    return { mag, df: this.fsTarget / n };
  }

  // Dominant peak in the gait band: prominence (vs band median) plus
  // concentration (peak±1 power / total band power). True gait is narrowband —
  // high concentration; aperiodic bursts are broadband — low concentration.
  gaitPeak(spec) {
    if (!spec) return { freq: 0, prominence: 0, concentration: 0 };
    const { mag, df } = spec;
    const lo = Math.max(2, Math.round(0.6 / df));
    const hi = Math.min(mag.length - 1, Math.round(2.8 / df));
    const bandLo = Math.max(2, Math.round(0.25 / df));
    const bandHi = Math.min(mag.length - 1, Math.round(5 / df));
    let peakI = lo;
    for (let i = lo; i <= hi; i++) if (mag[i] > mag[peakI]) peakI = i;
    const band = [];
    let bandPow = 0;
    for (let i = bandLo; i <= bandHi; i++) { band.push(mag[i]); bandPow += mag[i] * mag[i]; }
    band.sort((a, b) => a - b);
    const median = band[Math.floor(band.length / 2)] || 1e-9;
    let peakPow = 0;
    for (let i = Math.max(bandLo, peakI - 1); i <= Math.min(bandHi, peakI + 1); i++) peakPow += mag[i] * mag[i];
    return {
      freq: peakI * df,
      prominence: mag[peakI] / (median + 1e-9),
      concentration: peakPow / (bandPow + 1e-12),
    };
  }

  tick() {
    const now = this.samples.length ? this.samples[this.samples.length - 1].t : Date.now() / 1000;
    const recent2 = this.samples.filter((s) => s.t > now - 2).map((s) => s.rssi);
    const shortVar = variance(recent2);

    // RTT jitter: std-dev of recent ping times (multipath changes -> retries/jitter)
    const recentRtt = this.rtts.filter((r) => r.t > now - 3).map((r) => r.ms);
    const rttJitter = Math.sqrt(variance(recentRtt));

    // CSI channel live?
    const lastCsi = this.csiFrames[this.csiFrames.length - 1];
    this.csiActive = !!(lastCsi && now - lastCsi.t < 2);
    let csiMotion = 0;
    if (this.csiActive) {
      const recentCsi = this.csiFrames.filter((f) => f.t > now - 2);
      csiMotion = recentCsi.reduce((a, f) => a + f.motion, 0) / Math.max(1, recentCsi.length);
    }

    // Motion score: variance ratio over adaptive quiet baseline, with RTT
    // jitter as a secondary additive channel (capped — a lone ping spike must
    // not carry a detection by itself). CSI dominates when present.
    const rssiScore = shortVar / (this.baselineVar + 0.05);
    this.rssiScoreSmooth = 0.75 * this.rssiScoreSmooth + 0.25 * rssiScore;
    let motionScore = rssiScore;
    if (recentRtt.length >= 5) motionScore += Math.min(0.8, rttJitter / 12);
    if (this.csiActive) motionScore = Math.max(motionScore, csiMotion * 25);
    this.motionScoreSmooth = 0.75 * this.motionScoreSmooth + 0.25 * motionScore;

    // Adapt baseline only while quiet so the person's own motion never
    // poisons the reference. Slow upward drift allows recovery from a
    // too-low seed.
    if (motionScore < 1.6) this.baselineVar = 0.98 * this.baselineVar + 0.02 * Math.max(shortVar, 0.02);
    else this.baselineVar *= 1.0005;

    // Gait analysis. Walking must be evidenced by the RSSI channel itself
    // (the spectrum is computed from RSSI): elevated RSSI variance AND a
    // prominent periodic peak inside the physiological cadence band,
    // sustained over consecutive ticks — never by RTT jitter alone.
    const spec = this.spectrum();
    const gait = this.gaitPeak(spec);
    const freqStable = Math.abs(gait.freq - (this._lastGaitFreq ?? gait.freq)) < 0.25;
    this._lastGaitFreq = gait.freq;
    const gaitEvidence =
      this.rssiScoreSmooth > 1.8 &&
      gait.prominence > 5.5 &&
      gait.concentration > 0.3 &&
      freqStable &&
      gait.freq >= 0.8 && gait.freq <= 2.6;
    this.gaitStreak = gaitEvidence ? this.gaitStreak + 1 : 0;
    if (this.gaitStreak >= 5) { // ~0.6s of sustained, frequency-stable evidence
      this.gaitHoldUntil = now + 3;
      this.cadenceHz = gait.freq;
      this.cadenceSmooth = this.cadenceSmooth ? 0.8 * this.cadenceSmooth + 0.2 * gait.freq : gait.freq;
    }

    // State machine with hysteresis
    const prev = this.state;
    if (this.startedAt === null || now - this.startedAt < this.calibrationSecs) {
      this.state = STATES.CALIBRATING;
    } else if (now < this.gaitHoldUntil) {
      this.state = STATES.WALKING;
    } else if (this.motionScoreSmooth > 2.2) {
      this.state = STATES.MOTION;
    } else if (this.motionScoreSmooth < 1.4) {
      this.state = STATES.IDLE;
    } // between thresholds: hold previous state (hysteresis)
    if (this.state !== prev) this.stateSince = now;

    // Confidence: how unambiguous the evidence is for the current call.
    let confidence;
    if (this.state === STATES.IDLE) confidence = Math.min(1, 1.4 / (this.motionScoreSmooth + 0.2));
    else if (this.state === STATES.WALKING) confidence = Math.min(1, gait.prominence / 9);
    else confidence = Math.min(1, this.motionScoreSmooth / 5);

    return {
      t: now,
      state: this.state,
      stateSince: this.stateSince,
      motionScore: round2(this.motionScoreSmooth),
      shortVar: round2(shortVar),
      baselineVar: round2(this.baselineVar),
      rttJitter: round2(rttJitter),
      cadenceHz: this.state === STATES.WALKING ? round2(this.cadenceSmooth) : 0,
      gaitProminence: round2(gait.prominence),
      gaitFreq: round2(gait.freq),
      confidence: round2(Math.max(0, confidence)),
      csiActive: this.csiActive,
      csiMotion: round2(csiMotion),
      csiNodes: this.csiNodes
        ? Array.from(this.csiNodes, ([id, st]) => ({
            id, motion: round3(st.motionSmooth), live: now - st.lastT < 2 }))
        : [],
      spectrum: spec
        ? { df: spec.df, mag: Array.from(spec.mag.slice(0, Math.round(5 / spec.df))).map(round3) }
        : null,
    };
  }
}

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
