// house.js: builds the apartment from house.json: walls (with door gaps),
// floor grid, furniture, room labels, router/laptop nodes, Fresnel ellipsoid,
// and the RF coverage map.
import * as THREE from 'three';

const WALL_MAT = new THREE.MeshStandardMaterial({
  color: 0x16222e, roughness: 0.9, metalness: 0.05,
  transparent: true, opacity: 0.92,
});
const WALL_EDGE = new THREE.LineBasicMaterial({ color: 0x46d8ff, transparent: true, opacity: 0.35 });
const FURN_MAT = new THREE.MeshStandardMaterial({ color: 0x1d2c3a, roughness: 0.85, transparent: true, opacity: 1 });
const FURN_EDGE = new THREE.LineBasicMaterial({ color: 0x3a6a8a, transparent: true, opacity: 0.5 });

const BASE_OPACITY = new Map([[WALL_MAT, 0.92], [WALL_EDGE, 0.35], [FURN_MAT, 1], [FURN_EDGE, 0.5]]);

/**
 * Fade walls and furniture (0 = normal, 1 = ghosted) so a close-up camera
 * can see the body through them.
 */
export function setHouseFade(amount) {
  for (const [mat, base] of BASE_OPACITY) {
    const edge = mat.isLineBasicMaterial;
    mat.opacity = base * (1 - (edge ? 0.94 : 0.82) * amount);
    mat.depthWrite = amount < 0.5;
  }
}

function box(w, h, d, mat, edgeMat) {
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  g.add(mesh);
  g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
  return g;
}

// A wall segment along its local X axis, with optional door gap.
function wallSegment(len, height, thick, door) {
  const g = new THREE.Group();
  const parts = door
    ? [[0, door.at], [door.at + door.width, len]]
    : [[0, len]];
  for (const [a, b] of parts) {
    const w = b - a;
    if (w <= 0.01) continue;
    const seg = box(w, height, thick, WALL_MAT, WALL_EDGE);
    seg.position.set(a + w / 2, height / 2, 0);
    g.add(seg);
    if (door) { // lintel above the door opening
      const lintel = box(door.width, height - 2.05, thick, WALL_MAT, WALL_EDGE);
      lintel.position.set(door.at + door.width / 2, 2.05 + (height - 2.05) / 2, 0);
      g.add(lintel);
    }
  }
  return g;
}

function textSprite(text, color = '#6f8aa0', scale = 1.6, size = 26) {
  const pad = 8;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `700 ${size}px ui-monospace, Menlo, monospace`;
  c.width = ctx.measureText(text).width + pad * 2;
  c.height = size + pad * 2;
  const ctx2 = c.getContext('2d');
  ctx2.font = `700 ${size}px ui-monospace, Menlo, monospace`;
  ctx2.fillStyle = color;
  ctx2.textBaseline = 'middle';
  ctx2.fillText(text, pad, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set((c.width / c.height) * 0.35 * scale, 0.35 * scale, 1);
  return sp;
}

function routerNode(label) {
  const g = new THREE.Group();
  const body = box(0.26, 0.08, 0.18,
    new THREE.MeshStandardMaterial({ color: 0x0d1620, roughness: 0.5, emissive: 0x46d8ff, emissiveIntensity: 0.25 }),
    new THREE.LineBasicMaterial({ color: 0x46d8ff }));
  g.add(body);
  for (const dx of [-0.09, 0, 0.09]) {
    const ant = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x46d8ff, emissive: 0x46d8ff, emissiveIntensity: 0.6 }));
    ant.position.set(dx, 0.15, -0.08);
    ant.rotation.x = -0.25;
    g.add(ant);
  }
  const tag = textSprite(label, '#46d8ff', 1.3);
  tag.position.y = 0.5;
  g.add(tag);
  return g;
}

function laptopNode(label) {
  const g = new THREE.Group();
  const base = box(0.32, 0.015, 0.22, FURN_MAT, new THREE.LineBasicMaterial({ color: 0x3dffa6 }));
  g.add(base);
  const lid = box(0.32, 0.21, 0.012,
    new THREE.MeshStandardMaterial({ color: 0x0d1620, emissive: 0x3dffa6, emissiveIntensity: 0.3 }),
    new THREE.LineBasicMaterial({ color: 0x3dffa6 }));
  lid.position.set(0, 0.1, -0.11);
  lid.rotation.x = 0.2;
  g.add(lid);
  const tag = textSprite(label, '#3dffa6', 1.3);
  tag.position.y = 0.5;
  g.add(tag);
  return g;
}

export function buildHouse(cfg) {
  const g = new THREE.Group();
  const { width: W, depth: D, wallHeight: H, wallThickness: T } = cfg;

  // Floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshStandardMaterial({ color: 0x0a121c, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(W / 2, 0, D / 2);
  floor.receiveShadow = true;
  g.add(floor);

  const grid = new THREE.GridHelper(Math.max(W, D), Math.max(W, D), 0x1b3346, 0x12222f);
  grid.position.set(W / 2, 0.002, D / 2);
  g.add(grid);

  // Outer walls (low opacity so the camera can always see in)
  if (cfg.outerWalls) {
    const runs = [
      { from: [0, 0], to: [W, 0] }, { from: [0, D], to: [W, D] },
      { from: [0, 0], to: [0, D] }, { from: [W, 0], to: [W, D] },
    ];
    for (const r of runs) addWall(g, r, H * 0.45, T);
  }
  for (const w of cfg.innerWalls || []) addWall(g, w, H * 0.45, T);

  // Furniture
  for (const f of cfg.furniture || []) {
    const [w, h, d] = f.size;
    const item = box(w, h, d, FURN_MAT, FURN_EDGE);
    item.position.set(f.at[0], h / 2, f.at[1]);
    item.rotation.y = f.rotY || 0;
    g.add(item);
  }

  // Room labels on the floor
  for (const r of cfg.rooms || []) {
    const tag = textSprite(r.label, '#39536a', 2.2);
    tag.position.set(r.at[0], 0.06, r.at[1]);
    g.add(tag);
  }

  // RF endpoints
  const router = routerNode(cfg.router.label || 'ROUTER');
  router.position.set(cfg.router.at[0], cfg.router.at[1], cfg.router.at[2]);
  g.add(router);
  const laptop = laptopNode(cfg.laptop.label || 'RECEIVER');
  laptop.position.set(cfg.laptop.at[0], cfg.laptop.at[1], cfg.laptop.at[2]);
  g.add(laptop);

  // Direct LoS line
  const losGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(...cfg.router.at), new THREE.Vector3(...cfg.laptop.at)]);
  g.add(new THREE.Line(losGeo, new THREE.LineDashedMaterial({
    color: 0x46d8ff, dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.5 })));
  g.children[g.children.length - 1].computeLineDistances();

  // Fresnel sensing ellipsoid between TX and RX; its glow is driven by motionScore
  const a = new THREE.Vector3(...cfg.router.at);
  const b = new THREE.Vector3(...cfg.laptop.at);
  const dist = a.distanceTo(b);
  const fresnelMat = new THREE.MeshBasicMaterial({
    color: 0x46d8ff, transparent: true, opacity: 0.06, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const fresnel = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), fresnelMat);
  fresnel.scale.set(dist / 2 + 0.4, 0.9, 1.2);
  fresnel.position.copy(a).add(b).multiplyScalar(0.5);
  fresnel.lookAt(b);
  fresnel.rotateY(Math.PI / 2);
  g.add(fresnel);

  const labels = [];
  g.traverse((o) => { if (o.isSprite) labels.push(o); });
  return { group: g, fresnel, fresnelMat, router, laptop, labels, mid: fresnel.position.clone() };
}

// RF sensing-sensitivity field on the floor. Bistatic geometry: a scatterer at
// p perturbs the link proportionally to 1/(d_tx * d_rx) (radar-equation
// falloff), with extra weight near the direct path (Fresnel-zone crossings),
// attenuated per wall crossed. Honest physics, not measurement: it shows
// where THIS link can plausibly sense and where it is blind.
export function buildCoverage(cfg) {
  const W = cfg.width, D = cfg.depth;
  const tx = { x: cfg.router.at[0], z: cfg.router.at[2] };
  const rx = { x: cfg.laptop.at[0], z: cfg.laptop.at[2] };
  const walls = (cfg.innerWalls || []).map((w) => ({ a: w.from, b: w.to, door: w.door }));
  const res = 6; // cells per meter
  const c = document.createElement('canvas');
  c.width = Math.round(W * res * 4); c.height = Math.round(D * res * 4);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(c.width, c.height);
  const dLink = Math.hypot(tx.x - rx.x, tx.z - rx.z);

  const wallsCrossed = (x, z) => {
    let n = 0;
    for (const seg of walls) {
      // segment-segment intersection: (tx->p) and (rx->p) vs wall; count worst path
      for (const end of [tx, rx]) {
        if (segIntersect(end.x, end.z, x, z, seg.a[0], seg.a[1], seg.b[0], seg.b[1])) { n++; break; }
      }
    }
    return n;
  };

  for (let py = 0; py < c.height; py++) {
    for (let px = 0; px < c.width; px++) {
      const x = (px / c.width) * W, z = (py / c.height) * D;
      const d1 = Math.hypot(x - tx.x, z - tx.z) + 0.3;
      const d2 = Math.hypot(x - rx.x, z - rx.z) + 0.3;
      let s = 1 / (d1 * d2);
      const excess = d1 + d2 - 0.6 - dLink; // path excess over LoS
      s *= 1 + 1.6 * Math.exp(-excess * 1.1); // Fresnel-zone emphasis
      s *= Math.pow(0.45, wallsCrossed(x, z)); // ~3.5dB-ish per wall, coarse
      const v = Math.min(1, s / 1.1);
      const i = (py * c.width + px) * 4;
      // cold->hot: deep blue -> cyan -> green
      img.data[i] = 10 + 40 * v;
      img.data[i + 1] = 40 + 190 * v;
      img.data[i + 2] = 80 + 130 * Math.min(1, v * 1.4);
      img.data[i + 3] = 14 + 150 * v;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.85,
      depthWrite: false, blending: THREE.AdditiveBlending }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(W / 2, 0.015, D / 2);
  return mesh;
}

function segIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
  if (Math.abs(d) < 1e-12) return false;
  const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d;
  const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}

function addWall(parent, w, height, thick) {
  const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1];
  const len = Math.hypot(dx, dz);
  const seg = wallSegment(len, height, thick, w.door);
  seg.position.set(w.from[0], 0, w.from[1]);
  seg.rotation.y = -Math.atan2(dz, dx);
  parent.add(seg);
}
