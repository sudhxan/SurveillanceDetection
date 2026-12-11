// alerts.js: optional motion alert tones (Web Audio, armed by a user gesture).

export class Alerts {
  constructor() {
    this.on = false;
    this.ctx = null;
    this.lastAt = 0;
  }

  async setEnabled(on) {
    this.on = on;
    if (!on) return;
    this.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    await this.ctx.resume();
    this.tone(880, 0.1); // confirmation chirp
  }

  tone(freq = 880, dur = 0.12, delay = 0, gain = 0.22) {
    if (!this.on || !this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    osc.connect(g).connect(this.ctx.destination);
    const t0 = this.ctx.currentTime + delay;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  /** RF state change from quiet to motion or walking. */
  rf(state) {
    const now = performance.now();
    if (now - this.lastAt < 1500) return; // don't machine-gun on state flapping
    this.lastAt = now;
    if (state === 'motion') this.tone(880, 0.14);
    else if (state === 'walking') { this.tone(660, 0.12); this.tone(660, 0.12, 0.18); }
  }

  /** A recognized gesture: a soft rising chirp. */
  gesture() {
    this.tone(1046, 0.08, 0, 0.12);
    this.tone(1318, 0.1, 0.07, 0.12);
  }
}
