// human.js: articulated 3D body for both evidence channels.
//
//  - 'tracked': retargeted every frame from measured landmarks (camera or the
//    labelled simulation): pelvis, chest, neck, head, arms, hands with five
//    articulated fingers, legs and feet. Each part glows by its own motion.
//  - 'walking' / 'motion' / 'idle': a procedural reconstruction driven by the
//    WiFi detector. It is an inference, rendered translucent, and only appears
//    when the RF evidence says someone is there.
//
// Every limb segment is a pivot at its proximal joint with the mesh hanging
// along local -Y, so a segment's orientation is "the rotation taking -Y onto
// the measured bone direction", expressed in its parent's frame.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { P, H } from '../motion/landmarks.js';
import { frameYZ, frameZY, mid as mid3, sub as sub3 } from '../core/vec3.js';
import { createBodyMaterial, createGlowMaterial } from './materials.js';
import { COLORS, heatRGB } from '../core/palette.js';

/** Default proportions in meters (an average adult). */
export const RIG = Object.freeze({
  hipHalf: 0.095, shoulderHalf: 0.18, spine: 0.5, neck: 0.12,
  upperArm: 0.28, forearm: 0.26, thigh: 0.43, shin: 0.41, ankle: 0.065,
});

const FINGER_RIG = [
  { id: 'thumb', chain: [H.thumbCmc, H.thumbMcp, H.thumbIp, H.thumbTip], lens: [0.038, 0.03, 0.025], r: 0.0105 },
  { id: 'index', chain: [H.indexMcp, H.indexPip, H.indexDip, H.indexTip], lens: [0.042, 0.025, 0.021], r: 0.009, z: 0.028 },
  { id: 'middle', chain: [H.middleMcp, H.middlePip, H.middleDip, H.middleTip], lens: [0.047, 0.029, 0.023], r: 0.0092, z: 0.008 },
  { id: 'ring', chain: [H.ringMcp, H.ringPip, H.ringDip, H.ringTip], lens: [0.044, 0.027, 0.022], r: 0.0088, z: -0.012 },
  { id: 'pinky', chain: [H.pinkyMcp, H.pinkyPip, H.pinkyDip, H.pinkyTip], lens: [0.034, 0.02, 0.019], r: 0.0078, z: -0.03 },
];

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const SOLE = [new THREE.Vector3(0, -0.065, -0.055), new THREE.Vector3(0, -0.065, 0.16)];

/** A limb segment: pivot at the proximal joint, capsule hanging along -Y. */
class Segment {
  constructor({ length, radius, material, jointMaterial = null, jointScale = 1.3 }) {
    this.radius = radius;
    this.pivot = new THREE.Group();
    this.mesh = new THREE.Mesh(undefined, material);
    this.mesh.castShadow = true;
    this.pivot.add(this.mesh);
    this.end = new THREE.Group();
    this.pivot.add(this.end);
    if (jointMaterial) {
      this.joint = new THREE.Mesh(new THREE.SphereGeometry(radius * jointScale, 16, 12), jointMaterial);
      this.pivot.add(this.joint);
    }
    this.setLength(length);
  }

  setLength(length) {
    this.length = length;
    this.mesh.geometry?.dispose();
    this.mesh.geometry = new THREE.CapsuleGeometry(this.radius, Math.max(0.005, length - this.radius * 1.2), 6, 14);
    this.mesh.position.y = -length / 2;
    this.end.position.y = -length;
  }
}

const v3 = (p) => new THREE.Vector3(p.x, p.y, p.z);

export class Human {
  /**
   * @param {object} [o]
   * @param {number} [o.color] base color (hex)
   */
  constructor({ color = COLORS.cyan } = {}) {
    this.color = color;
    this.materials = [];
    this.partMats = {};
    this.jointMats = {};
    this.jointMeshes = {};
    this.heat = {};

    const part = (key, opts) => {
      const m = createBodyMaterial(color, opts);
      this.partMats[key] = m;
      this.materials.push(m);
      return m;
    };
    const glow = (key) => {
      const m = createGlowMaterial(new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.45));
      this.jointMats[key] = m;
      this.materials.push(m);
      return m;
    };
    const trunkMat = createBodyMaterial(color);
    this.materials.push(trunkMat);

    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.root.add(this.body);

    // ---- pelvis + abdomen (rotate with the hips) ----
    this.pelvis = new THREE.Group();
    this.pelvis.position.y = RIG.thigh + RIG.shin + RIG.ankle;
    this.body.add(this.pelvis);
    const hips = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.15, 0.18, 3, 0.06), trunkMat);
    hips.position.y = 0.02;
    hips.castShadow = true;
    const abdomen = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.1, 6, 16), trunkMat);
    abdomen.position.y = 0.16;
    abdomen.scale.set(1.25, 1, 0.85);
    abdomen.castShadow = true;
    this.pelvis.add(hips, abdomen);

    // ---- chest (rotates with the shoulders, pivots at the hip center) ----
    this.chest = new THREE.Group();
    this.pelvis.add(this.chest);
    const chestMat = part('chest');
    this.chestMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.125, 0.16, 8, 18), chestMat);
    this.chestMesh.position.y = 0.34;
    this.chestMesh.scale.set(1.3, 1, 0.78);
    this.chestMesh.castShadow = true;
    this.chest.add(this.chestMesh);

    // ---- neck + head ----
    this.neck = new THREE.Group();
    this.neck.position.y = RIG.spine;
    this.chest.add(this.neck);
    const neckMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.07, 4, 12), trunkMat);
    neckMesh.position.y = 0.05;
    this.neck.add(neckMesh);
    const neckJoint = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10), glow('head'));
    this.jointMeshes.head = neckJoint;
    this.neck.add(neckJoint);
    this.head = new THREE.Group();
    this.head.position.y = RIG.neck;
    this.neck.add(this.head);
    const headMat = part('head');
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 28, 20), headMat);
    skull.position.y = 0.09;
    skull.scale.set(0.9, 1.08, 1);
    skull.castShadow = true;
    // Visor band across the eyes: shows exactly where the face points.
    const visorMat = createGlowMaterial(0xe8fbff, 0.9);
    this.materials.push(visorMat);
    const visor = new THREE.Mesh(
      new THREE.SphereGeometry(0.108, 32, 6, Math.PI / 2 - 0.95, 1.9, Math.PI / 2 - 0.2, 0.26), visorMat);
    visor.position.y = 0.09;
    visor.scale.set(0.92, 1.08, 1.03);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.04, 10), headMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 0.07, 0.106);
    this.head.add(skull, visor, nose);

    // ---- arms, hands, fingers ----
    this.limbs = {};
    for (const [s, sign] of [['L', 1], ['R', -1]]) {
      const upper = new Segment({ length: RIG.upperArm, radius: 0.05, material: part(`upperArm${s}`), jointMaterial: glow(`upperArm${s}`) });
      upper.pivot.position.set(sign * RIG.shoulderHalf, RIG.spine - 0.02, 0);
      this.chest.add(upper.pivot);
      const fore = new Segment({ length: RIG.forearm, radius: 0.042, material: part(`forearm${s}`), jointMaterial: glow(`forearm${s}`) });
      upper.end.add(fore.pivot);

      const hand = new THREE.Group();
      fore.end.add(hand);
      const handMat = part(`hand${s}`);
      const palm = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.092, 0.082, 2, 0.012), handMat);
      palm.position.y = -0.046;
      palm.castShadow = true;
      const wristJoint = new THREE.Mesh(new THREE.SphereGeometry(0.034, 14, 10), glow(`hand${s}`));
      hand.add(palm, wristJoint);

      const fingers = {};
      for (const f of FINGER_RIG) {
        const base = new THREE.Group();
        if (f.id === 'thumb') {
          base.position.set(-sign * 0.012, -0.022, 0.034);
        } else {
          base.position.set(0, -0.09, f.z);
        }
        hand.add(base);
        const segs = [];
        let parent = base;
        for (const len of f.lens) {
          const seg = new Segment({ length: len, radius: f.r, material: handMat });
          parent.add(seg.pivot);
          segs.push(seg);
          parent = seg.end;
        }
        fingers[f.id] = segs;
      }

      const thigh = new Segment({ length: RIG.thigh, radius: 0.07, material: part(`thigh${s}`), jointMaterial: glow(`thigh${s}`), jointScale: 1.15 });
      thigh.pivot.position.set(sign * RIG.hipHalf, 0, 0);
      this.pelvis.add(thigh.pivot);
      const shin = new Segment({ length: RIG.shin, radius: 0.055, material: part(`shin${s}`), jointMaterial: glow(`shin${s}`) });
      thigh.end.add(shin.pivot);
      const foot = new THREE.Group();
      shin.end.add(foot);
      const footMesh = new THREE.Mesh(new RoundedBoxGeometry(0.095, 0.07, 0.24, 2, 0.03), part(`foot${s}`));
      footMesh.position.set(0, -0.03, 0.05);
      footMesh.castShadow = true;
      const ankleJoint = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10), glow(`foot${s}`));
      foot.add(footMesh, ankleJoint);

      this.limbs[s] = { sign, upper, fore, hand, fingers, thigh, shin, foot };
      this.jointMeshes[`upperArm${s}`] = upper.joint;
      this.jointMeshes[`forearm${s}`] = fore.joint;
      this.jointMeshes[`hand${s}`] = wristJoint;
      this.jointMeshes[`thigh${s}`] = thigh.joint;
      this.jointMeshes[`shin${s}`] = shin.joint;
      this.jointMeshes[`foot${s}`] = ankleJoint;
    }
    this.relaxFingers(1);

    // ---- ground ring: presence indicator ----
    this.disc = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.42, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    this.disc.rotation.x = -Math.PI / 2;
    this.disc.position.y = 0.015;
    this.root.add(this.disc);

    this.mode = 'hidden';     // hidden | idle | motion | walking | tracked
    this.visibility = 0;
    this.phase = 0;
    this.cadence = 1.6;
    this.pathT = 0;
    this.path = null;
    this.tracked = null;
    this.proportionsKey = '';
    this.anchor = new THREE.Vector3();
    this.setOpacity(0);
  }

  // ---------------- public API ----------------

  setPath(points2d) {
    const pts = points2d.map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.path = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.4);
  }

  setMode(mode, cadenceHz) {
    this.mode = mode;
    if (cadenceHz > 0.1) this.cadence = cadenceHz;
  }

  /** Engine track state (landmarks, frames, hands, proportions, image). */
  setTrackedState(state) {
    this.tracked = state;
    if (state?.proportions) this.setProportions(state.proportions);
  }

  /** Per-segment activity 0..1 (keys as in landmarks.SEGMENT_JOINT). */
  setHeat(activity) {
    this.heatTarget = activity;
  }

  /** Fit segment lengths to measured bone lengths (clamped to sane ratios). */
  setProportions(p) {
    const key = Object.values(p).map((v) => v.toFixed(3)).join(',');
    if (key === this.proportionsKey) return;
    this.proportionsKey = key;
    const fit = (v, d) => d * Math.min(1.25, Math.max(0.8, v / d));
    const upperArm = fit(p.upperArm, RIG.upperArm);
    const forearm = fit(p.forearm, RIG.forearm);
    const thigh = fit(p.thigh, RIG.thigh);
    const shin = fit(p.shin, RIG.shin);
    const shoulderHalf = fit(p.shoulderWidth / 2, RIG.shoulderHalf);
    const hipHalf = fit(p.hipWidth / 2, RIG.hipHalf);
    const spine = fit(p.spine, RIG.spine);
    for (const L of Object.values(this.limbs)) {
      L.upper.setLength(upperArm);
      L.fore.setLength(forearm);
      L.thigh.setLength(thigh);
      L.shin.setLength(shin);
      L.upper.pivot.position.set(L.sign * shoulderHalf, spine - 0.02, 0);
      L.thigh.pivot.position.set(L.sign * hipHalf, 0, 0);
    }
    this.neck.position.y = spine;
    this.pelvis.position.y = thigh + shin + RIG.ankle;
  }

  update(dt, time) {
    const targetVis = this.mode === 'hidden' ? 0 : 1;
    this.visibility += (targetVis - this.visibility) * Math.min(1, dt * 3);
    const solid = this.mode === 'tracked' ? 1 : 0.55; // measured pose renders solid
    this.setOpacity(this.visibility * solid);
    this.disc.material.opacity = 0.45 * this.visibility;
    this.root.visible = this.visibility > 0.02;
    if (!this.root.visible) return;

    if (this.mode === 'tracked' && this.tracked) this.applyTrackedPose(dt);
    else if (this.mode === 'walking' && this.path) this.animateWalk(dt);
    else if (this.mode === 'motion') this.animateFidget(dt, time);
    else this.animateIdle(dt, time);

    this.applyHeat(dt);
    const pulse = 1 + Math.sin(time * 3) * 0.06;
    this.disc.scale.set(pulse, pulse, 1);
  }

  /** World position of a body point, for trails and motion arrows. */
  effector(name, out = new THREE.Vector3()) {
    const L = this.limbs;
    switch (name) {
      case 'handL': return L.L.fingers.middle[1].end.getWorldPosition(out);
      case 'handR': return L.R.fingers.middle[1].end.getWorldPosition(out);
      case 'footL': return L.L.foot.localToWorld(out.copy(SOLE[1]));
      case 'footR': return L.R.foot.localToWorld(out.copy(SOLE[1]));
      case 'head': return this.head.localToWorld(out.set(0, 0.2, 0));
      default: return this.pelvis.getWorldPosition(out);
    }
  }

  /** The object at a joint, for attaching labels. */
  jointObject(segmentKey) {
    if (segmentKey === 'head') return this.neck;
    if (segmentKey === 'chest') return this.chest;
    const s = segmentKey.at(-1);
    const L = this.limbs[s];
    if (!L) return this.pelvis;
    const k = segmentKey.slice(0, -1);
    return { upperArm: L.upper.pivot, forearm: L.fore.pivot, hand: L.hand, thigh: L.thigh.pivot,
      shin: L.shin.pivot, foot: L.foot }[k] ?? this.pelvis;
  }

  // ---------------- measured-pose retargeting ----------------

  applyTrackedPose(dt) {
    const s = this.tracked;
    const L = s.landmarks;
    const k = 1 - Math.exp(-dt * 30);

    // Face the default viewpoint; lateral position follows the hips in the image.
    this.root.rotation.y += angleDelta(this.root.rotation.y, 0) * Math.min(1, dt * 5);
    const hipL = s.image?.[P.hipL], hipR = s.image?.[P.hipR];
    if (hipL && hipR) {
      const targetX = this.anchor.x + ((hipL.x + hipR.x) / 2 - 0.5) * 2.2;
      this.root.position.x += (targetX - this.root.position.x) * Math.min(1, dt * 6);
      this.root.position.z += (this.anchor.z - this.root.position.z) * Math.min(1, dt * 6);
    }
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(_rootQ);

    const setBasis = (obj, B) => {
      _m.makeBasis(v3(B.x), v3(B.y), v3(B.z));
      _q.setFromRotationMatrix(_m).premultiply(_rootQ);
      obj.parent.getWorldQuaternion(_pq).invert();
      _q.premultiply(_pq);
      obj.quaternion.slerp(_q, k);
      obj.updateMatrixWorld(true);
    };
    const aim = (obj, rest, from, to) => {
      _v.set(to.x - from.x, to.y - from.y, to.z - from.z);
      if (_v.lengthSq() < 1e-8) return;
      _v.normalize().applyQuaternion(_rootQ);
      obj.parent.getWorldQuaternion(_pq).invert();
      _v.applyQuaternion(_pq);
      _q.setFromUnitVectors(rest, _v);
      obj.quaternion.slerp(_q, k);
      obj.updateMatrixWorld(true);
    };

    setBasis(this.pelvis, s.frames.pelvis);
    setBasis(this.chest, s.frames.chest);
    const shMid = mid3(L[P.shoulderL], L[P.shoulderR]);
    aim(this.neck, UP, shMid, mid3(L[P.earL], L[P.earR]));
    setBasis(this.head, s.frames.head);

    for (const side of ['L', 'R']) {
      const limb = this.limbs[side];
      const idx = (n) => P[n + side];
      aim(limb.upper.pivot, DOWN, L[idx('shoulder')], L[idx('elbow')]);
      aim(limb.fore.pivot, DOWN, L[idx('elbow')], L[idx('wrist')]);
      const hand = s.hands?.[side];
      setBasis(limb.hand, handBasis(L, side, hand?.landmarks));
      if (hand?.landmarks) {
        const HL = hand.landmarks;
        for (const f of FINGER_RIG) {
          const segs = limb.fingers[f.id];
          for (let i = 0; i < 3; i++) aim(segs[i].pivot, DOWN, HL[f.chain[i]], HL[f.chain[i + 1]]);
        }
      } else {
        this.relaxFingers(k, side);
      }

      aim(limb.thigh.pivot, DOWN, L[idx('hip')], L[idx('knee')]);
      aim(limb.shin.pivot, DOWN, L[idx('knee')], L[idx('ankle')]);
      setBasis(limb.foot, frameZY(sub3(L[idx('toe')], L[idx('heel')]), sub3(L[idx('knee')], L[idx('ankle')])));
    }

    // Ground the body: keep the lowest sole on the floor (squats, knee lifts).
    const vis = s.visibility;
    const feetSeen = Math.min(vis[P.ankleL], vis[P.ankleR], vis[P.toeL], vis[P.toeR]) > 0.5;
    let target = 0;
    if (feetSeen) {
      let minY = Infinity;
      for (const side of ['L', 'R']) {
        for (const p of SOLE) {
          this.limbs[side].foot.localToWorld(_v.copy(p));
          minY = Math.min(minY, _v.y - this.root.position.y);
        }
      }
      target = this.body.position.y - minY;
    }
    this.body.position.y += (target - this.body.position.y) * Math.min(1, dt * 10);
  }

  // ---------------- procedural RF reconstruction ----------------

  animateWalk(dt) {
    this.phase += dt * Math.PI * this.cadence; // 2 steps per stride cycle
    const sp = this.phase;
    const A = 0.55;
    const { L, R } = this.limbs;
    this.resetTrackedParts(dt);
    lerpRot(L.thigh.pivot, 'x', Math.sin(sp) * A, dt, 14);
    lerpRot(R.thigh.pivot, 'x', Math.sin(sp + Math.PI) * A, dt, 14);
    L.shin.pivot.rotation.x = Math.max(0, -Math.sin(sp - 0.6)) * 1.0;
    R.shin.pivot.rotation.x = Math.max(0, -Math.sin(sp + Math.PI - 0.6)) * 1.0;
    lerpRot(L.upper.pivot, 'x', Math.sin(sp + Math.PI) * 0.45, dt, 14);
    lerpRot(R.upper.pivot, 'x', Math.sin(sp) * 0.45, dt, 14);
    L.fore.pivot.rotation.x = -0.35;
    R.fore.pivot.rotation.x = -0.35;
    this.body.position.y = Math.abs(Math.sin(sp)) * 0.045;
    this.pelvis.rotation.z = Math.sin(sp) * 0.05;
    this.chest.rotation.x = 0.06;

    const speed = 0.72 * this.cadence; // ~0.72 m per step
    this.pathT = (this.pathT + (speed * dt) / this.path.getLength()) % 1;
    const pos = this.path.getPointAt(this.pathT);
    const tan = this.path.getTangentAt(this.pathT);
    this.root.position.set(pos.x, 0, pos.z);
    const yaw = Math.atan2(tan.x, tan.z);
    this.root.rotation.y += angleDelta(this.root.rotation.y, yaw) * Math.min(1, dt * 6);
  }

  animateFidget(dt, time) {
    const n = time * 2.3;
    const { L, R } = this.limbs;
    this.resetTrackedParts(dt);
    lerpRot(L.upper.pivot, 'x', Math.sin(n * 1.7) * 0.7 - 0.3, dt, 6);
    lerpRot(R.upper.pivot, 'x', Math.sin(n * 1.3 + 1.4) * 0.7 - 0.3, dt, 6);
    L.fore.pivot.rotation.x = -0.6 + Math.sin(n * 2.1) * 0.3;
    R.fore.pivot.rotation.x = -0.6 + Math.cos(n * 1.9) * 0.3;
    lerpRot(this.chest, 'x', Math.sin(n * 0.9) * 0.08, dt, 6);
    lerpRot(this.pelvis, 'y', Math.sin(n * 0.6) * 0.35, dt, 4);
    this.relaxLegs(dt);
    this.body.position.y *= 1 - Math.min(1, dt * 4);
  }

  animateIdle(dt, time) {
    const n = time * 1.1;
    const { L, R } = this.limbs;
    this.resetTrackedParts(dt);
    lerpRot(L.upper.pivot, 'x', 0.05, dt, 4);
    lerpRot(R.upper.pivot, 'x', 0.05, dt, 4);
    L.fore.pivot.rotation.x = -0.12;
    R.fore.pivot.rotation.x = -0.12;
    lerpRot(this.chest, 'x', 0.02 + Math.sin(n) * 0.015, dt, 4);
    lerpRot(this.pelvis, 'y', Math.sin(n * 0.4) * 0.08, dt, 3);
    this.relaxLegs(dt);
    this.body.position.y = Math.sin(n) * 0.008;
  }

  /** Ease parts that only the tracked mode drives back to rest. */
  resetTrackedParts(dt) {
    const k = Math.min(1, dt * 6);
    for (const o of [this.head, this.neck]) o.quaternion.slerp(_identity, k);
    for (const side of ['L', 'R']) {
      const limb = this.limbs[side];
      limb.hand.quaternion.slerp(_identity, k);
      limb.foot.quaternion.slerp(_identity, k);
      for (const o of [limb.upper.pivot, limb.fore.pivot, limb.thigh.pivot, limb.shin.pivot]) {
        o.rotation.y *= 1 - k;
        o.rotation.z *= 1 - k;
      }
    }
    this.relaxFingers(k);
  }

  relaxFingers(k, only) {
    for (const side of only ? [only] : ['L', 'R']) {
      const sign = this.limbs[side].sign;
      for (const [id, segs] of Object.entries(this.limbs[side].fingers)) {
        segs.forEach((seg, i) => {
          if (id === 'thumb') _e.set(i === 0 ? -0.55 : 0, 0, -sign * (i === 0 ? 0.1 : 0.2));
          else _e.set(0, 0, -sign * (0.18 + i * 0.1));
          _q.setFromEuler(_e);
          seg.pivot.quaternion.slerp(_q, k);
        });
      }
    }
  }

  relaxLegs(dt) {
    for (const L of Object.values(this.limbs)) {
      for (const p of [L.thigh.pivot, L.shin.pivot]) p.rotation.x *= 1 - Math.min(1, dt * 6);
    }
  }

  // ---------------- appearance ----------------

  setOpacity(v) {
    for (const m of this.materials) m.opacity = m.userData.baseOpacity * v;
  }

  applyHeat(dt) {
    const target = this.heatTarget ?? {};
    const k = 1 - Math.exp(-dt / 0.08);
    for (const [key, mat] of Object.entries(this.partMats)) {
      const a = (this.heat[key] = (this.heat[key] ?? 0) + ((target[key] ?? 0) - (this.heat[key] ?? 0)) * k);
      const [r, g, b] = heatRGB(a, this.color);
      _c.setRGB(r, g, b);
      mat.color.copy(mat.userData.baseColor).lerp(_c, Math.min(1, a * 1.6));
      mat.emissive.copy(_c).multiplyScalar(0.14 + a * 0.75);
      mat.userData.rim.rimColor.value.copy(_c);
      mat.userData.rim.rimStrength.value = 0.75 + a * 1.6;
      const jm = this.jointMats[key];
      if (jm) {
        jm.color.copy(jm.userData.baseColor).lerp(_c, Math.min(1, a * 2));
        const mesh = this.jointMeshes[key];
        if (mesh) mesh.scale.setScalar(1 + a * 0.8);
      }
    }
  }
}

/** Hand orientation: fingers along local -Y, index side along +Z. */
function handBasis(L, side, handLandmarks) {
  if (handLandmarks) {
    const HL = handLandmarks;
    const fingers = sub3(HL[H.middleMcp], HL[H.wrist]);
    return frameYZ({ x: -fingers.x, y: -fingers.y, z: -fingers.z }, sub3(HL[H.indexMcp], HL[H.pinkyMcp]));
  }
  const w = L[P[`wrist${side}`]], i = L[P[`index${side}`]], p = L[P[`pinky${side}`]];
  const fingers = sub3(mid3(i, p), w);
  return frameYZ({ x: -fingers.x, y: -fingers.y, z: -fingers.z }, sub3(i, p));
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _rootQ = new THREE.Quaternion();
const _identity = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _c = new THREE.Color();

function lerpRot(obj, axis, target, dt, rate = 10) {
  obj.rotation[axis] += (target - obj.rotation[axis]) * Math.min(1, dt * rate);
}

function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
