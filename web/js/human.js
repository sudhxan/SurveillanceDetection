// human.js — procedural rigged mannequin.
// The pose is an INFERENCE layer: it renders a body state consistent with what
// the DSP detected (idle / motion / walking at measured cadence). It is honest
// about that — opacity and a holo material signal "reconstruction", and the
// figure only materializes when presence evidence exists.
import * as THREE from 'three';

const BASE_BODY_MAT = new THREE.MeshStandardMaterial({
  color: 0x46d8ff, emissive: 0x1a8db8, emissiveIntensity: 0.55,
  transparent: true, opacity: 0.0, roughness: 0.4, metalness: 0.1,
  depthWrite: false,
});
const BASE_JOINT_MAT = new THREE.MeshBasicMaterial({
  color: 0x9aecff, transparent: true, opacity: 0.0, depthWrite: false,
});

function capsule(r, len, mat) {
  return new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mat);
}
function joint(mat, r = 0.045) {
  return new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), mat);
}

// limb: a pivot group at the proximal joint, capsule hanging down local -Y.
function limb(r, len, bodyMat, jointMat) {
  const pivot = new THREE.Group();
  const seg = capsule(r, len, bodyMat);
  seg.position.y = -(len / 2 + r);
  pivot.add(seg);
  pivot.add(joint(jointMat, r * 1.25));
  pivot.userData.len = len + 2 * r;
  return pivot;
}

export class Human {
  constructor({ color } = {}) {
    this.bodyMat = BASE_BODY_MAT.clone();
    this.jointMat = BASE_JOINT_MAT.clone();
    if (color) {
      this.bodyMat.color.set(color);
      this.bodyMat.emissive.set(color).multiplyScalar(0.55);
    }
    this.root = new THREE.Group();      // world position on the floor
    this.body = new THREE.Group();      // vertical bob applied here
    this.root.add(this.body);

    const hipH = 0.92;
    this.pelvis = new THREE.Group();
    this.pelvis.position.y = hipH;
    this.body.add(this.pelvis);

    // torso + head
    this.torso = capsule(0.13, 0.34, this.bodyMat);
    this.torso.position.y = 0.31;
    this.pelvis.add(this.torso);
    this.head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), this.bodyMat);
    this.head.position.y = 0.68;
    this.pelvis.add(this.head);

    // legs (pivot at hips)
    this.thighL = limb(0.06, 0.32, this.bodyMat, this.jointMat); this.thighL.position.set(0.1, 0, 0);
    this.thighR = limb(0.06, 0.32, this.bodyMat, this.jointMat); this.thighR.position.set(-0.1, 0, 0);
    this.pelvis.add(this.thighL, this.thighR);
    this.shinL = limb(0.05, 0.3, this.bodyMat, this.jointMat); this.shinL.position.y = -0.44;
    this.shinR = limb(0.05, 0.3, this.bodyMat, this.jointMat); this.shinR.position.y = -0.44;
    this.thighL.add(this.shinL); this.thighR.add(this.shinR);

    // arms (pivot at shoulders)
    this.armL = limb(0.045, 0.26, this.bodyMat, this.jointMat); this.armL.position.set(0.21, 0.5, 0);
    this.armR = limb(0.045, 0.26, this.bodyMat, this.jointMat); this.armR.position.set(-0.21, 0.5, 0);
    this.pelvis.add(this.armL, this.armR);
    this.foreL = limb(0.04, 0.24, this.bodyMat, this.jointMat); this.foreL.position.y = -0.35;
    this.foreR = limb(0.04, 0.24, this.bodyMat, this.jointMat); this.foreR.position.y = -0.35;
    this.armL.add(this.foreL); this.armR.add(this.foreR);

    // ground disc: presence indicator under the figure
    this.disc = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.4, 40),
      new THREE.MeshBasicMaterial({ color: 0x46d8ff, transparent: true, opacity: 0,
        side: THREE.DoubleSide, depthWrite: false }));
    this.disc.rotation.x = -Math.PI / 2;
    this.disc.position.y = 0.02;
    this.root.add(this.disc);

    this.phase = 0;          // walk-cycle phase
    this.visibility = 0;     // 0..1 fade driven by presence evidence
    this.mode = 'hidden';    // hidden | idle | motion | walking | tracked
    this.cadence = 1.6;      // steps/sec (one step = half stride cycle)
    this.pathT = 0;          // param along walk path
    this.path = null;        // THREE.CatmullRomCurve3
    this.pose = null;        // latest external pose {pts: Vector3[33], imageX}
    this.anchor = new THREE.Vector3(); // where the tracked figure stands
  }

  // External measured pose (MediaPipe world landmarks, already mapped to
  // scene axes, pelvis-centered, meters). Index map: BlazePose 33.
  setExternalPose(pts, imageX) {
    this.pose = { pts, imageX };
  }

  setPath(points2d) {
    const pts = points2d.map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.path = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.4);
  }

  setMode(mode, cadenceHz) {
    this.mode = mode;
    if (cadenceHz > 0.1) this.cadence = cadenceHz;
  }

  update(dt, time) {
    // fade toward target visibility
    const targetVis = this.mode === 'hidden' ? 0 : 1;
    this.visibility += (targetVis - this.visibility) * Math.min(1, dt * 2.5);
    const v = this.visibility;
    const solid = this.mode === 'tracked' ? 0.8 : 0.5; // measured pose renders solid
    this.bodyMat.opacity = solid * v;
    this.jointMat.opacity = 0.85 * v;
    this.disc.material.opacity = 0.45 * v;
    this.root.visible = v > 0.02;
    if (!this.root.visible) return;

    const lerpRot = (obj, axis, target, rate = 10) => {
      obj.rotation[axis] += (target - obj.rotation[axis]) * Math.min(1, dt * rate);
    };

    if (this.mode === 'tracked' && this.pose) {
      this.applyTrackedPose(dt);
    } else if (this.mode === 'walking' && this.path) {
      // stride cycle: 2 steps per cycle -> cycle freq = cadence/2
      this.phase += dt * Math.PI * this.cadence;
      const sp = this.phase;
      const A = 0.55;                       // thigh swing amplitude
      lerpRot(this.thighL, 'x', Math.sin(sp) * A, 14);
      lerpRot(this.thighR, 'x', Math.sin(sp + Math.PI) * A, 14);
      // knee flexes on the back-swing
      this.shinL.rotation.x = Math.max(0, -Math.sin(sp - 0.6)) * 1.0;
      this.shinR.rotation.x = Math.max(0, -Math.sin(sp + Math.PI - 0.6)) * 1.0;
      // contralateral arm swing
      lerpRot(this.armL, 'x', Math.sin(sp + Math.PI) * 0.45, 14);
      lerpRot(this.armR, 'x', Math.sin(sp) * 0.45, 14);
      this.foreL.rotation.x = -0.35; this.foreR.rotation.x = -0.35;
      // vertical bob at 2x step freq + slight pelvis roll
      this.body.position.y = Math.abs(Math.sin(sp)) * 0.045;
      this.pelvis.rotation.z = Math.sin(sp) * 0.05;
      this.torso.rotation.x = 0.06;

      // travel along path; speed ~ stride length (0.72 m/step typical) * cadence
      const speed = 0.72 * this.cadence;
      const len = this.path.getLength();
      this.pathT = (this.pathT + (speed * dt) / len) % 1;
      const pos = this.path.getPointAt(this.pathT);
      const tan = this.path.getTangentAt(this.pathT);
      this.root.position.set(pos.x, 0, pos.z);
      const yaw = Math.atan2(tan.x, tan.z);
      this.root.rotation.y += angleDelta(this.root.rotation.y, yaw) * Math.min(1, dt * 6);
    } else if (this.mode === 'motion') {
      // non-periodic movement: torso/arm activity in place
      const n = time * 2.3;
      lerpRot(this.armL, 'x', Math.sin(n * 1.7) * 0.7 - 0.3, 6);
      lerpRot(this.armR, 'x', Math.sin(n * 1.3 + 1.4) * 0.7 - 0.3, 6);
      this.foreL.rotation.x = -0.6 + Math.sin(n * 2.1) * 0.3;
      this.foreR.rotation.x = -0.6 + Math.cos(n * 1.9) * 0.3;
      lerpRot(this.torso, 'x', Math.sin(n * 0.9) * 0.08, 6);
      lerpRot(this.pelvis, 'y', Math.sin(n * 0.6) * 0.35, 4);
      this.relaxLegs(dt);
      this.body.position.y *= 1 - Math.min(1, dt * 4);
    } else { // idle: breathing sway
      const n = time * 1.1;
      lerpRot(this.armL, 'x', 0.05, 4); lerpRot(this.armR, 'x', 0.05, 4);
      this.foreL.rotation.x = -0.12; this.foreR.rotation.x = -0.12;
      lerpRot(this.torso, 'x', 0.02 + Math.sin(n) * 0.015, 4);
      lerpRot(this.pelvis, 'y', Math.sin(n * 0.4) * 0.08, 3);
      this.relaxLegs(dt);
      this.body.position.y = Math.sin(n) * 0.008;
    }

    // presence disc pulse
    const pulse = 1 + Math.sin(time * 3) * 0.06;
    this.disc.scale.set(pulse, pulse, 1);
  }

  // ---- measured-pose retargeting (vision channel) ----
  // Each rig segment hangs along local -Y from its pivot. For a desired world
  // direction d (proximal -> distal landmark), the pivot's world quaternion is
  // the rotation taking (0,-1,0) onto d; convert to parent-local and apply.
  applyTrackedPose(dt) {
    const P = this.pose.pts; // BlazePose indices
    const L = { shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16,
      hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankleL: 27, ankleR: 28, nose: 0 };

    // face the default viewpoint; lateral drift follows the camera-frame hip x
    this.root.rotation.y += angleDelta(this.root.rotation.y, 0) * Math.min(1, dt * 5);
    if (Number.isFinite(this.pose.imageX)) {
      const targetX = this.anchor.x + (this.pose.imageX - 0.5) * 2.2;
      this.root.position.x += (targetX - this.root.position.x) * Math.min(1, dt * 6);
      this.root.position.z += (this.anchor.z - this.root.position.z) * Math.min(1, dt * 6);
    }

    // pelvis basis from hip line + spine (gives lean and twist exactly)
    const hipC = P[L.hipL].clone().add(P[L.hipR]).multiplyScalar(0.5);
    const shC = P[L.shoulderL].clone().add(P[L.shoulderR]).multiplyScalar(0.5);
    const xAxis = P[L.hipL].clone().sub(P[L.hipR]).normalize();
    const yAxis = shC.clone().sub(hipC).normalize();
    const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
    const xOrtho = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
    _m.makeBasis(xOrtho, yAxis, zAxis);
    _q.setFromRotationMatrix(_m);
    this.pelvis.quaternion.slerp(_q, Math.min(1, dt * 14));
    this.torso.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);

    const aim = (pivot, from, to) => {
      _v.copy(P[to]).sub(P[from]);
      if (_v.lengthSq() < 1e-6) return;
      _v.normalize();
      _qw.setFromUnitVectors(DOWN, _v);
      pivot.parent.getWorldQuaternion(_q).invert().multiply(_qw);
      pivot.quaternion.slerp(_q, Math.min(1, dt * 16));
      pivot.updateMatrixWorld(true);
    };
    // mirror display: subject's left limbs drive the rig's +x side
    aim(this.thighL, L.hipL, L.kneeL);   aim(this.shinL, L.kneeL, L.ankleL);
    aim(this.thighR, L.hipR, L.kneeR);   aim(this.shinR, L.kneeR, L.ankleR);
    aim(this.armL, L.shoulderL, L.elbowL); aim(this.foreL, L.elbowL, L.wristL);
    aim(this.armR, L.shoulderR, L.elbowR); aim(this.foreR, L.elbowR, L.wristR);

    // crouch/jump: pelvis height follows ankle-to-hip vertical extent
    const ankleY = Math.min(P[L.ankleL].y, P[L.ankleR].y);
    const legRise = hipC.y - ankleY; // ~0.85m standing
    this.body.position.y += ((Math.max(0.4, Math.min(1.0, legRise)) - 0.85) - this.body.position.y) * Math.min(1, dt * 8);
  }

  relaxLegs(dt) {
    for (const l of [this.thighL, this.thighR, this.shinL, this.shinR]) {
      l.rotation.x *= 1 - Math.min(1, dt * 6);
    }
  }
}

const DOWN = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qw = new THREE.Quaternion();
const _m = new THREE.Matrix4();

function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
