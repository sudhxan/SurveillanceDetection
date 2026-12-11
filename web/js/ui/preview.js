// preview.js: draws the tracked landmarks over the live camera preview, with
// each bone colored by how fast that body part is moving.

import { P, HAND_CONNECTIONS } from '../motion/landmarks.js';
import { heatRGB, cssRGB } from '../core/palette.js';

/** Bones to draw, each tied to the body segment whose heat colors it. */
const BONES = [
  [P.shoulderL, P.shoulderR, 'chest'], [P.shoulderL, P.hipL, 'chest'], [P.shoulderR, P.hipR, 'chest'], [P.hipL, P.hipR, 'chest'],
  [P.earL, P.eyeL, 'head'], [P.eyeL, P.eyeR, 'head'], [P.eyeR, P.earR, 'head'], [P.mouthL, P.mouthR, 'head'],
  ...['L', 'R'].flatMap((s) => [
    [P[`shoulder${s}`], P[`elbow${s}`], `upperArm${s}`],
    [P[`elbow${s}`], P[`wrist${s}`], `forearm${s}`],
    [P[`wrist${s}`], P[`index${s}`], `hand${s}`], [P[`wrist${s}`], P[`pinky${s}`], `hand${s}`],
    [P[`hip${s}`], P[`knee${s}`], `thigh${s}`],
    [P[`knee${s}`], P[`ankle${s}`], `shin${s}`],
    [P[`ankle${s}`], P[`heel${s}`], `foot${s}`], [P[`heel${s}`], P[`toe${s}`], `foot${s}`], [P[`ankle${s}`], P[`toe${s}`], `foot${s}`],
  ]),
];

export class PreviewOverlay {
  constructor(video, canvas) {
    this.video = video;
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
  }

  /**
   * @param {object[]} tracks engine states (image landmarks are normalized 0..1)
   * @param {number[]} colors hex color per track id
   */
  draw(tracks, colors) {
    const vw = this.video.videoWidth || 1280, vh = this.video.videoHeight || 720;
    if (this.c.width !== vw || this.c.height !== vh) { this.c.width = vw; this.c.height = vh; }
    const { ctx } = this;
    ctx.clearRect(0, 0, vw, vh);
    const lw = Math.max(2, vw / 260);
    for (const s of tracks) {
      const img = s.image;
      if (!img) continue;
      const color = colors[s.id] ?? 0x46d8ff;
      ctx.lineCap = 'round';
      for (const [a, b, seg] of BONES) {
        if (!img[a] || !img[b] || Math.min(s.visibility[a], s.visibility[b]) < 0.5) continue;
        const heat = s.segmentActivity[seg] ?? 0;
        ctx.strokeStyle = cssRGB(heatRGB(heat, color), 0.9);
        ctx.lineWidth = lw * (1 + heat);
        ctx.beginPath();
        ctx.moveTo(img[a].x * vw, img[a].y * vh);
        ctx.lineTo(img[b].x * vw, img[b].y * vh);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < img.length; i++) {
        if (!img[i] || s.visibility[i] < 0.5) continue;
        ctx.beginPath();
        ctx.arc(img[i].x * vw, img[i].y * vh, lw * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const side of ['L', 'R']) {
        const hi = s.hands?.[side]?.image;
        if (!hi) continue;
        ctx.strokeStyle = cssRGB(heatRGB(s.segmentActivity[`hand${side}`] ?? 0, color), 0.9);
        ctx.lineWidth = lw * 0.8;
        for (const [a, b] of HAND_CONNECTIONS) {
          ctx.beginPath();
          ctx.moveTo(hi[a].x * vw, hi[a].y * vh);
          ctx.lineTo(hi[b].x * vw, hi[b].y * vh);
          ctx.stroke();
        }
      }
    }
  }

  clear() {
    this.ctx.clearRect(0, 0, this.c.width, this.c.height);
  }
}
