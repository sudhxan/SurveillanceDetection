// charts.js — lightweight canvas charts: RSSI strip chart + fluctuation spectrum.

export class RssiChart {
  constructor(canvas, { seconds = 20 } = {}) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.seconds = seconds;
    this.data = []; // {t, rssi, noise}
  }
  push(samples) {
    this.data.push(...samples);
    const cutoff = (this.data[this.data.length - 1]?.t ?? 0) - this.seconds;
    while (this.data.length && this.data[0].t < cutoff) this.data.shift();
  }
  draw() {
    const { c, ctx, data } = this;
    if (c.width !== c.clientWidth * 2) { c.width = c.clientWidth * 2; c.height = c.clientHeight * 2; }
    const W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    if (data.length < 2) return;
    const tEnd = data[data.length - 1].t, tStart = tEnd - this.seconds;
    let lo = Infinity, hi = -Infinity;
    for (const d of data) { lo = Math.min(lo, d.rssi); hi = Math.max(hi, d.rssi); }
    lo -= 2; hi += 2;
    const x = (t) => ((t - tStart) / this.seconds) * W;
    const y = (v) => H - ((v - lo) / (hi - lo)) * H;

    // grid lines each 2 dB
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let v = Math.ceil(lo / 2) * 2; v < hi; v += 2) {
      ctx.beginPath(); ctx.moveTo(0, y(v)); ctx.lineTo(W, y(v)); ctx.stroke();
    }
    // rssi trace
    ctx.strokeStyle = '#46d8ff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    data.forEach((d, i) => (i ? ctx.lineTo(x(d.t), y(d.rssi)) : ctx.moveTo(x(d.t), y(d.rssi))));
    ctx.stroke();
    // labels
    ctx.fillStyle = 'rgba(160,200,230,0.7)';
    ctx.font = '20px ui-monospace, Menlo, monospace';
    ctx.fillText(`${hi - 2 | 0}`, 6, 22);
    ctx.fillText(`${lo + 2 | 0}`, 6, H - 8);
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
    const { c, ctx } = this;
    if (c.width !== c.clientWidth * 2) { c.width = c.clientWidth * 2; c.height = c.clientHeight * 2; }
    const W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    if (!this.spec || !this.smooth) return;
    const { df } = this.spec;
    const mag = this.smooth;
    const max = Math.max(0.02, ...mag.slice(2)); // skip DC bins for scale
    const bw = W / mag.length;

    // gait band shading 0.6–2.8 Hz
    const gx1 = (0.6 / df / mag.length) * W, gx2 = (2.8 / df / mag.length) * W;
    ctx.fillStyle = 'rgba(61,255,166,0.07)';
    ctx.fillRect(gx1, 0, gx2 - gx1, H);

    for (let i = 1; i < mag.length; i++) {
      const h = Math.min(1, mag[i] / max) * (H - 14);
      const f = i * df;
      const inBand = f >= 0.6 && f <= 2.8;
      ctx.fillStyle = inBand ? 'rgba(61,255,166,0.85)' : 'rgba(70,216,255,0.45)';
      ctx.fillRect(i * bw, H - h, Math.max(1, bw - 1.5), h);
    }
    // peak marker
    if (peakFreq > 0.1) {
      const px = (peakFreq / df / mag.length) * W;
      ctx.strokeStyle = '#ffc34d';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke();
    }
    // axis labels
    ctx.fillStyle = 'rgba(160,200,230,0.7)';
    ctx.font = '20px ui-monospace, Menlo, monospace';
    for (const f of [1, 2, 3, 4]) {
      const px = (f / df / mag.length) * W;
      ctx.fillText(`${f}Hz`, px - 18, H - 4);
    }
  }
}
