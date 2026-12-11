// hand-analysis.js: finger articulation and static hand shapes from the
// 21 MediaPipe hand landmarks (scene frame, meters, any origin).

import { H, FINGERS } from './landmarks.js';
import { RAD, sub, norm, dot, dist, angleBetween, clamp, v3 } from '../core/vec3.js';

const UP = v3(0, 1, 0);

/** Sum of the three flexion angles of a finger when fully curled (degrees). */
const FULL_CURL = 230;
const THUMB_FULL_CURL = 110;

export const HAND_SHAPES = Object.freeze({
  fist: 'Fist',
  open: 'Open palm',
  point: 'Pointing',
  victory: 'Victory',
  thumbsUp: 'Thumbs up',
  thumbsDown: 'Thumbs down',
  pinch: 'Pinch',
  horns: 'Horns',
});

/**
 * @param {Array<{x,y,z}>} L 21 hand landmarks
 * @returns {{ fingers: Record<string, {curl, angles, extended}>, pinch, palmSize, shape }}
 */
export function analyzeHand(L) {
  const wrist = L[H.wrist];
  const palmSize = Math.max(1e-3, dist(wrist, L[H.middleMcp]));
  const fingers = {};

  for (const f of FINGERS) {
    const [a, b, c, d] = f.chain.map((i) => L[i]);
    const base = sub(a, wrist);
    const s1 = sub(b, a), s2 = sub(c, b), s3 = sub(d, c);
    const angles = [angleBetween(base, s1), angleBetween(s1, s2), angleBetween(s2, s3)].map((r) => r * RAD);
    if (f.id === 'thumb') {
      // Thumb: the CMC angle depends on palm shape, so curl uses MCP + IP only,
      // and "extended" also requires the tip to stand away from the index finger.
      const bend = angles[1] + angles[2];
      const away = dist(L[H.thumbTip], L[H.indexPip]) / palmSize;
      fingers.thumb = {
        curl: clamp(bend / THUMB_FULL_CURL, 0, 1),
        angles,
        extended: bend < 55 && away > 0.55,
        dir: norm(sub(d, b)),
      };
    } else {
      const sum = angles[0] + angles[1] + angles[2];
      fingers[f.id] = {
        curl: clamp(sum / FULL_CURL, 0, 1),
        angles,
        extended: sum < 75,
        curled: sum > 140,
      };
    }
  }

  const pinch = dist(L[H.thumbTip], L[H.indexTip]) / palmSize;
  return { fingers, pinch, palmSize, shape: classifyShape(fingers, pinch) };
}

function classifyShape(F, pinch) {
  const { thumb, index, middle, ring, pinky } = F;
  const four = [index, middle, ring, pinky];
  if (pinch < 0.3 && !index.curled && !index.extended) return 'pinch';
  if (four.every((f) => f.curled)) {
    if (thumb.extended) {
      const up = dot(thumb.dir, UP);
      if (up > 0.5) return 'thumbsUp';
      if (up < -0.5) return 'thumbsDown';
    }
    return 'fist';
  }
  if (four.every((f) => f.extended)) return 'open';
  if (index.extended && middle.curled && ring.curled && pinky.curled) return 'point';
  if (index.extended && middle.extended && ring.curled && pinky.curled) return 'victory';
  if (index.extended && pinky.extended && middle.curled && ring.curled) return 'horns';
  return null;
}

/** Mean finger curl change rate (curl units per second) between two analyses. */
export function fingerActivity(prev, next, dt) {
  if (!prev || !next || dt <= 0) return 0;
  let sum = 0;
  for (const f of FINGERS) sum += Math.abs(next.fingers[f.id].curl - prev.fingers[f.id].curl);
  return sum / FINGERS.length / dt;
}
