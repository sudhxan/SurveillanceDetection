// vec3.js: small, allocation-light 3D math on plain {x, y, z} objects.
//
// The motion engine runs in the browser and in Node tests, so it stays free of
// three.js. A "basis" is an orthonormal frame {x, y, z} whose members are the
// frame's axes expressed in the parent space (the columns of a 3x3 rotation).

export const RAD = 180 / Math.PI;
export const DEG = Math.PI / 180;

export const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const clone = (a) => ({ x: a.x, y: a.y, z: a.z });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const len = (a) => Math.hypot(a.x, a.y, a.z);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
export const lerp = (a, b, t) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});

export function norm(a) {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 };
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Unsigned angle between two vectors, in radians. */
export function angleBetween(a, b) {
  const la = len(a), lb = len(b);
  if (la < 1e-12 || lb < 1e-12) return 0;
  return Math.acos(clamp(dot(a, b) / (la * lb), -1, 1));
}

/** Angle at vertex b of the triangle a-b-c, in radians. */
export const angleAt = (a, b, c) => angleBetween(sub(a, b), sub(c, b));

// ---------- bases (rotation frames) ----------

export const IDENTITY = Object.freeze({ x: v3(1, 0, 0), y: v3(0, 1, 0), z: v3(0, 0, 1) });

/** Express world vector v in basis B. */
export const toLocal = (B, v) => ({ x: dot(v, B.x), y: dot(v, B.y), z: dot(v, B.z) });

/** Map local vector v (in basis B) back to the parent space. */
export const fromLocal = (B, v) => ({
  x: B.x.x * v.x + B.y.x * v.y + B.z.x * v.z,
  y: B.x.y * v.x + B.y.y * v.y + B.z.y * v.z,
  z: B.x.z * v.x + B.y.z * v.y + B.z.z * v.z,
});

/** A * B (apply B, then A). */
export const mulBasis = (A, B) => ({ x: fromLocal(A, B.x), y: fromLocal(A, B.y), z: fromLocal(A, B.z) });

/** Express basis B relative to basis A (A^T * B). */
export const relBasis = (A, B) => ({ x: toLocal(A, B.x), y: toLocal(A, B.y), z: toLocal(A, B.z) });

/** Orthonormal frame where x is exact and y is as close to yRaw as possible. */
export function frameXY(xRaw, yRaw) {
  const x = norm(xRaw);
  const z = norm(cross(x, yRaw));
  return { x, y: cross(z, x), z };
}

/** Orthonormal frame where x is exact and z is as close to zRaw as possible. */
export function frameXZ(xRaw, zRaw) {
  const x = norm(xRaw);
  const y = norm(cross(zRaw, x));
  return { x, y, z: cross(x, y) };
}

/** Orthonormal frame where z is exact and y is as close to yRaw as possible. */
export function frameZY(zRaw, yRaw) {
  const z = norm(zRaw);
  const x = norm(cross(yRaw, z));
  return { x, y: cross(z, x), z };
}

/** Orthonormal frame where y is exact and z is as close to zRaw as possible. */
export function frameYZ(yRaw, zRaw) {
  const y = norm(yRaw);
  const x = norm(cross(y, zRaw));
  return { x, y, z: cross(x, y) };
}

/** Rotation angle (radians) between two orthonormal bases. */
export function rotationBetween(A, B) {
  const R = relBasis(A, B);
  const trace = R.x.x + R.y.y + R.z.z;
  return Math.acos(clamp((trace - 1) / 2, -1, 1));
}

export function rotX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v3(1, 0, 0), y: v3(0, c, s), z: v3(0, -s, c) };
}
export function rotY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v3(c, 0, -s), y: v3(0, 1, 0), z: v3(s, 0, c) };
}
export function rotZ(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v3(c, s, 0), y: v3(-s, c, 0), z: v3(0, 0, 1) };
}

/** Chain several bases left to right: chain(A, B, C) = A * B * C. */
export const chain = (...Bs) => Bs.reduce((acc, B) => mulBasis(acc, B));

/** Signed angle (radians) to wrap into (-PI, PI]. */
export function wrapAngle(a) {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}
