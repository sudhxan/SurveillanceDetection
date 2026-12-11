// palette.js: one color system for the 3D scene, canvas charts and HUD.

export const COLORS = Object.freeze({
  bg: 0x070a10,
  cyan: 0x46d8ff,
  green: 0x3dffa6,
  amber: 0xffc34d,
  red: 0xff5d7a,
  violet: 0xb98aff,
  slate: 0x6f8aa0,
});

/** Colors for camera-tracked people, in track order. */
export const PERSON_COLORS = Object.freeze([0x46d8ff, 0x3dffa6, 0xb98aff, 0xffc34d]);

const HEAT_STOPS = [
  [0.0, null],          // the part's own base color
  [0.45, 0xffc34d],     // amber: clearly moving
  [1.0, 0xff5d7a],      // hot pink-red: fast
];

const rgb = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

/**
 * Heat color for an activity level.
 * @param {number} a activity 0..1
 * @param {number} baseHex color at rest
 * @returns {number[]} [r, g, b] in 0..1
 */
export function heatRGB(a, baseHex) {
  const x = Math.min(1, Math.max(0, a));
  const stops = HEAT_STOPS.map(([p, c]) => [p, rgb(c ?? baseHex)]);
  for (let i = 1; i < stops.length; i++) {
    const [p1, c1] = stops[i];
    const [p0, c0] = stops[i - 1];
    if (x <= p1) {
      const k = (x - p0) / (p1 - p0);
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k];
    }
  }
  return stops.at(-1)[1];
}

export const cssRGB = ([r, g, b], alpha = 1) =>
  `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;

export const hexCss = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
