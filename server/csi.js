// csi.js: validation of ESP32 CSI frames arriving over UDP.
//
// The UDP port is open to the local network, so every frame is treated as
// untrusted input: bounded size, finite numbers only, a sane node id.

export const MAX_DATAGRAM_BYTES = 16 * 1024;
export const MAX_SUBCARRIERS = 512;
const NODE_ID = /^[\w.-]{1,32}$/;

/**
 * Parse one datagram.
 * @param {Buffer|string} msg
 * @param {number} now  seconds, used when the frame has no valid timestamp
 * @returns {{ t: number, csi: number[], node: string } | null} null if invalid
 */
export function parseCsiFrame(msg, now = Date.now() / 1000) {
  if (msg.length > MAX_DATAGRAM_BYTES) return null;
  let frame;
  try {
    frame = JSON.parse(msg.toString());
  } catch {
    return null;
  }
  if (!frame || typeof frame !== 'object' || !Array.isArray(frame.csi)) return null;
  const { csi } = frame;
  if (csi.length < 1 || csi.length > MAX_SUBCARRIERS) return null;
  if (!csi.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  // Accept device timestamps only if they are close to our clock; otherwise
  // a skewed device clock would corrupt the time-windowed DSP.
  const t = typeof frame.t === 'number' && Number.isFinite(frame.t) && Math.abs(frame.t - now) < 30 ? frame.t : now;
  const node = typeof frame.node === 'string' && NODE_ID.test(frame.node) ? frame.node : 'node-1';
  return { t, csi, node };
}
