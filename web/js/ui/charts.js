// charts.js: canvas charts for the RF channel: RSSI strip chart and the
// fluctuation spectrum used for gait detection.

const FONT = '600 19px "SF Mono", ui-monospace, Menlo, monospace';
const AXIS = 'rgba(160, 196, 224, 0.62)';
const GRID = 'rgba(255, 255, 255, 0.05)';

/** Match the canvas backing store to its CSS size at 2x for crisp lines. */
function fit(c) {
  const w = Math.round(c.clientWidth * 2), h = Math.round(c.clientHeight * 2);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return [w, h];
}

export class RssiChart {
  constructor(canvas, { seconds = 20 } = {}) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.seconds = seconds;
    this.data = []; // {t, rssi, noise}
  }

  push(samples) {
    this.data.push(...samples);
    const cutoff = (this.data.at(-1)?.t ?? 0) - this.seconds;
    while (this.data.length && this.data[0].t < cutoff) this.data.shift();
  }

  draw() {
    const { ctx, data } = this;
    const [W, H] = fit(this.c);
    ctx.clearRect(0, 0, W, H);
    if (data.length < 2) return;
    const tEnd = data.at(-1).t, tStart = tEnd - this.seconds;
    let lo = Infinity, hi = -Infinity;
    for (const d of data) { lo = Math.min(lo, d.rssi); hi = Math.max(hi, d.rssi); }
    lo -= 2; hi += 2;
    const x = (t) => ((t - tStart) / this.seconds) * W;
    const y = (v) => H - ((v - lo) / (hi - lo)) * H;

    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    for (let v = Math.ceil(lo / 2) * 2; v < hi; v += 2) {
      ctx.beginPath(); ctx.moveTo(0, y(v)); ctx.lineTo(W, y(v)); ctx.stroke();
    }
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(70, 216, 255, 0.28)');
    grad.addColorStop(1, 'rgba(70, 216, 255, 0)');
    ctx.beginPath();
    data.forEach((d, i) => (i ? ctx.lineTo(x(d.t), y(d.rssi)) : ctx.moveTo(x(d.t), y(d.rssi))));
    ctx.lineTo(x(tEnd), H); ctx.lineTo(x(data[0].t), H); ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    data.forEach((d, i) => (i ? ctx.lineTo(x(d.t), y(d.rssi)) : ctx.moveTo(x(d.t), y(d.rssi))));
    ctx.strokeStyle = '#46d8ff';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.fillStyle = AXIS;
    ctx.font = FONT;
    ctx.fillText(`${Math.round(hi - 2)}`, 8, 24);
    ctx.fillText(`${Math.round(lo + 2)}`, 8, H - 10);
  }
}

export class SpectrumChart {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.spec = null;   // {df, mag[]}
    this.smooth = null;
  }

  push(spec) {
    this.spec = spec;
    if (!spec) return;
    if (!this.smooth || this.smooth.length !== spec.mag.length) this.smooth = spec.mag.slice();
    else for (let i = 0; i < spec.mag.length; i++) this.smooth[i] = 0.6 * this.smooth[i] + 0.4 * spec.mag[i];
  }

  draw(peakFreq) {
    const { ctx } = this;
    const [W, H] = fit(this.c);
    ctx.clearRect(0, 0, W, H);
    if (!this.spec || !this.smooth) return;
    const { df } = this.spec;
    const mag = this.smooth;
    const max = Math.max(0.02, ...mag.slice(2)); // skip DC bins for scale
    const bw = W / mag.length;
    const fx = (f) => (f / df / mag.length) * W;

    ctx.fillStyle = 'rgba(61, 255, 166, 0.07)';
    ctx.fillRect(fx(0.6), 0, fx(2.8) - fx(0.6), H);

    for (let i = 1; i < mag.length; i++) {
      const h = Math.min(1, mag[i] / max) * (H - 26);
      const f = i * df;
      ctx.fillStyle = f >= 0.6 && f <= 2.8 ? 'rgba(61, 255, 166, 0.85)' : 'rgba(70, 216, 255, 0.45)';
      ctx.fillRect(i * bw, H - 22 - h, Math.max(1, bw - 1.5), h);
    }
    if (peakFreq > 0.1) {
      ctx.strokeStyle = '#ffc34d';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(fx(peakFreq), 0); ctx.lineTo(fx(peakFreq), H - 22); ctx.stroke();
    }
    ctx.fillStyle = AXIS;
    ctx.font = FONT;
    for (const f of [1, 2, 3, 4]) ctx.fillText(`${f} Hz`, fx(f) - 22, H - 2);
  }
}
