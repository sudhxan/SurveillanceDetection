// body-fx.js: 3D motion read-outs attached to a figure:
//   - glowing motion trails behind hands, feet and head
//   - velocity arrows on the fastest-moving body parts
//   - live joint-angle labels at the joints
//   - the raw measured skeleton (landmarks + bones) as an overlay
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { POSE_CONNECTIONS, POSE_COUNT, HAND_CONNECTIONS, HAND_COUNT, P, H } from '../motion/landmarks.js';
import { heatRGB } from '../core/palette.js';

const TRAIL_POINTS = 48;       // line resolution
const TRAIL_SECS = 0.7;         // how much motion history a trail shows
const EFFECTORS = ['handL', 'handR', 'footL', 'footR', 'head'];
const LABELLED = ['neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'hipL', 'hipR', 'kneeL', 'kneeR'];
const MAX_ARROWS = 3;

export class BodyFx {
  /**
   * @param {import('./human.js').Human} human
   * @param {THREE.Scene} scene
   */
  constructor(human, scene) {
    this.human = human;
    this.scene = scene;
    this.color = new THREE.Color(human.color);
    this.options = { trails: true, arrows: true, labels: true, skeleton: false };
    this.group = new THREE.Group();
    scene.add(this.group);

    this.trails = EFFECTORS.map(() => this.makeTrail());
    this.arrows = Array.from({ length: MAX_ARROWS }, () => {
      const a = new MotionArrow();
      this.group.add(a.group);
      return a;
    });
    this.prevDistal = {};
    this.velocity = {};

    this.labels = {};
    for (const id of LABELLED) {
      const el = document.createElement('div');
      el.className = 'jlabel';
      const obj = new CSS2DObject(el);
      obj.center.set(-0.15, 0.5);
      this.labels[id] = { el, obj, text: '' };
    }

    this.skeleton = this.makeSkeleton();
    this.group.add(this.skeleton.group);
  }

  setOptions(o) {
    Object.assign(this.options, o);
  }

  makeTrail() {
    const positions = new Float32Array(TRAIL_POINTS * 3);
    const colors = new Float32Array(TRAIL_POINTS * 3);
    const geo = new LineGeometry();
    geo.setPositions(positions);
    geo.setColors(colors);
    const mat = new LineMaterial({
      linewidth: 3, vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, worldUnits: false,
    });
    const line = new Line2(geo, mat);
    line.frustumCulled = false;
    line.visible = false;
    this.group.add(line);
    return { line, geo, points: [], history: [] };
  }

  makeSkeleton() {
    const group = new THREE.Group();
    group.visible = false;
    group.renderOrder = 10;
    const count = POSE_COUNT + HAND_COUNT * 2;
    const pos = new Float32Array(count * 3);
    const ptsGeo = new THREE.BufferGeometry();
    ptsGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(ptsGeo, new THREE.PointsMaterial({
      color: 0xffffff, size: 0.028, transparent: true, opacity: 0.95, depthTest: false,
    }));
    const pairs = [
      ...POSE_CONNECTIONS,
      ...HAND_CONNECTIONS.map(([a, b]) => [POSE_COUNT + a, POSE_COUNT + b]),
      ...HAND_CONNECTIONS.map(([a, b]) => [POSE_COUNT + HAND_COUNT + a, POSE_COUNT + HAND_COUNT + b]),
    ];
    const index = pairs.flat();
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', ptsGeo.getAttribute('position'));
    lineGeo.setIndex(index);
    const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({
      color: 0xd8f6ff, transparent: true, opacity: 0.8, depthTest: false,
    }));
    points.renderOrder = lines.renderOrder = 10;
    group.add(lines, points);
    return { group, pos, ptsGeo, lineGeo, points };
  }

  /**
   * @param {number} dt
   * @param {object|null} state engine track state (null when not tracked)
   * @param {{ showLabels: boolean }} view
   */
  update(dt, state, view) {
    const visible = this.human.root.visible && this.human.visibility > 0.3;
    this.updateTrails(visible && this.options.trails);
    this.updateArrows(dt, visible && this.options.arrows ? state : null);
    this.updateLabels(visible && this.options.labels && view.showLabels ? state : null);
    this.updateSkeleton(visible && this.options.skeleton ? state : null);
  }

  updateTrails(on) {
    const now = performance.now() / 1000;
    EFFECTORS.forEach((name, i) => {
      const tr = this.trails[i];
      tr.line.visible = on;
      if (!on) { tr.points.length = 0; return; }
      // Time-based history, so trail length is the same at any frame rate.
      tr.history = tr.history ?? [];
      tr.history.unshift({ t: now, p: this.human.effector(name, new THREE.Vector3()) });
      while (tr.history.length > 2 && now - tr.history.at(-1).t > TRAIL_SECS) tr.history.pop();
      tr.points = resampleTrail(tr.history, now);
      const heat = this.human.heat[name] ?? 0;
      const [r, g, b] = heatRGB(heat, this.human.color);
      // Write the strip straight into the line's segment buffers (no per-frame
      // allocation): segment k runs from point k to point k + 1.
      const pos = tr.geo.attributes.instanceStart.data;
      const col = tr.geo.attributes.instanceColorStart.data;
      for (let k = 0; k < TRAIL_POINTS - 1; k++) {
        const a = tr.points[Math.min(k, tr.points.length - 1)];
        const b2 = tr.points[Math.min(k + 1, tr.points.length - 1)];
        pos.array.set([a.x, a.y, a.z, b2.x, b2.y, b2.z], k * 6);
        const f0 = Math.pow(1 - k / TRAIL_POINTS, 1.6) * (0.35 + heat * 0.9);
        const f1 = Math.pow(1 - (k + 1) / TRAIL_POINTS, 1.6) * (0.35 + heat * 0.9);
        col.array.set([r * f0, g * f0, b * f0, r * f1, g * f1, b * f1], k * 6);
      }
      pos.needsUpdate = true;
      col.needsUpdate = true;
    });
  }

  /** World position of the distal end of the part a joint moves. */
  distal(jointId, out) {
    const h = this.human;
    const s = jointId.at(-1);
    const limb = h.limbs[s];
    switch (jointId.slice(0, -1)) {
      case 'shoulder': return limb.fore.pivot.getWorldPosition(out);
      case 'elbow': return limb.hand.getWorldPosition(out);
      case 'wrist': return h.effector(`hand${s}`, out);
      case 'hip': return limb.shin.pivot.getWorldPosition(out);
      case 'knee': return limb.foot.getWorldPosition(out);
      case 'ankle': return h.effector(`foot${s}`, out);
      default:
        return jointId === 'neck' ? h.effector('head', out) : h.neck.getWorldPosition(out);
    }
  }

  updateArrows(dt, state) {
    const ranked = state
      ? Object.values(state.joints).filter((j) => j.moving).sort((a, b) => b.activity - a.activity).slice(0, MAX_ARROWS)
      : [];
    const k = 1 - Math.exp(-dt / 0.08);
    if (state) {
      for (const j of Object.values(state.joints)) {
        const p = this.distal(j.id, new THREE.Vector3());
        const prev = this.prevDistal[j.id];
        const vel = (this.velocity[j.id] ??= new THREE.Vector3());
        if (prev && dt > 0) vel.lerp(_tmp.copy(p).sub(prev).divideScalar(dt), k);
        this.prevDistal[j.id] = p;
      }
    }
    this.arrows.forEach((arrow, i) => {
      const j = ranked[i];
      const vel = j && this.velocity[j.id];
      if (!j || !vel || vel.length() < 0.15) { arrow.group.visible = false; return; }
      this.distal(j.id, _from);
      const [r, g, b] = heatRGB(0.5 + j.activity * 0.5, this.human.color);
      arrow.set(_from, _tmp.copy(vel).normalize(), Math.min(0.45, Math.max(0.1, vel.length() * 0.2)), r, g, b);
    });
  }

  updateLabels(state) {
    for (const id of LABELLED) {
      const lab = this.labels[id];
      const joint = state?.joints[id];
      const want = !!(joint && joint.visible);
      if (want && !lab.obj.parent) this.human.jointObject(joint.segment).add(lab.obj);
      if (!want) { if (lab.obj.parent) lab.obj.parent.remove(lab.obj); continue; }
      const text = `${Math.round(joint.value)}°`;
      if (text !== lab.text) { lab.el.textContent = text; lab.text = text; }
      lab.el.classList.toggle('moving', joint.moving);
    }
  }

  updateSkeleton(state) {
    const sk = this.skeleton;
    sk.group.visible = !!state;
    if (!state) return;
    const L = state.landmarks;
    for (let i = 0; i < POSE_COUNT; i++) sk.pos.set([L[i].x, L[i].y, L[i].z], i * 3);
    ['L', 'R'].forEach((side, n) => {
      const hand = state.hands?.[side]?.landmarks;
      const base = (POSE_COUNT + n * HAND_COUNT) * 3;
      const wrist = L[P[`wrist${side}`]];
      for (let i = 0; i < HAND_COUNT; i++) {
        const q = hand ? { x: hand[i].x - hand[H.wrist].x + wrist.x, y: hand[i].y - hand[H.wrist].y + wrist.y,
          z: hand[i].z - hand[H.wrist].z + wrist.z } : wrist;
        sk.pos.set([q.x, q.y, q.z], base + i * 3);
      }
    });
    sk.ptsGeo.getAttribute('position').needsUpdate = true;
    sk.ptsGeo.computeBoundingSphere();
    // Landmarks are hip-centered in the figure's frame: mount at its pelvis.
    this.human.pelvis.getWorldPosition(sk.group.position);
    this.human.root.getWorldQuaternion(sk.group.quaternion);
  }

  dispose() {
    for (const lab of Object.values(this.labels)) lab.obj.parent?.remove(lab.obj);
    this.scene.remove(this.group);
  }
}

/** Sample a time-stamped history (newest first) at TRAIL_POINTS even steps. */
function resampleTrail(history, now) {
  const out = [];
  let j = 0;
  for (let k = 0; k < TRAIL_POINTS; k++) {
    const t = now - (k / (TRAIL_POINTS - 1)) * TRAIL_SECS;
    while (j < history.length - 1 && history[j + 1].t >= t) j++;
    const a = history[j], b = history[Math.min(j + 1, history.length - 1)];
    const span = a.t - b.t;
    const f = span > 1e-6 ? Math.min(1, Math.max(0, (a.t - t) / span)) : 0;
    out.push(new THREE.Vector3().lerpVectors(a.p, b.p, f));
  }
  return out;
}

/** A glowing 3D arrow (shaft + head) showing a body part's velocity. */
class MotionArrow {
  constructor() {
    this.mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false });
    this.shaft = new THREE.Mesh(SHAFT_GEO, this.mat);
    this.head = new THREE.Mesh(HEAD_GEO, this.mat);
    this.group = new THREE.Group();
    this.group.add(this.shaft, this.head);
    this.group.visible = false;
  }

  set(origin, dir, length, r, g, b) {
    const headLen = Math.min(0.07, length * 0.4);
    this.group.visible = true;
    this.group.position.copy(origin);
    this.group.quaternion.setFromUnitVectors(Y_AXIS, dir);
    this.shaft.scale.set(1, length - headLen, 1);
    this.shaft.position.y = (length - headLen) / 2;
    this.head.scale.set(1, headLen / 0.07, 1);
    this.head.position.y = length - headLen / 2;
    this.mat.color.setRGB(r, g, b);
  }
}

const SHAFT_GEO = new THREE.CylinderGeometry(0.008, 0.008, 1, 10);
const HEAD_GEO = new THREE.ConeGeometry(0.028, 0.07, 14);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _tmp = new THREE.Vector3();
const _from = new THREE.Vector3();
