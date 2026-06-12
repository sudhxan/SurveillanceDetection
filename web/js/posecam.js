// posecam.js — optional vision channel: MediaPipe PoseLandmarker (multi-person).
// Role in this app: ground-truth / calibration rig. WiFi remains the detector;
// this provides measured joint data locally in-browser (nothing is uploaded),
// and is the labeling source you'd use to train a CSI->pose model.
import * as THREE from 'three';

const MP_VERSION = '0.10.14';
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

export class PoseCam {
  constructor(videoEl, { maxPeople = 4 } = {}) {
    this.video = videoEl;
    this.maxPeople = maxPeople;
    this.landmarker = null;
    this.running = false;
    this.lastVideoTime = -1;
    this.poses = [];        // [{pts: Vector3[33], imageX, score}]
    this.lastDetectionAt = 0;
  }

  async start() {
    const visionModule = await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs`);
    const { FilesetResolver, PoseLandmarker } = visionModule;
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    this.landmarker = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: this.maxPeople,
      minPoseDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480 }, audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();
    this.running = true;
  }

  stop() {
    this.running = false;
    const stream = this.video.srcObject;
    if (stream) for (const tr of stream.getTracks()) tr.stop();
    this.video.srcObject = null;
    this.poses = [];
  }

  // Call once per render frame. Maps MediaPipe world landmarks (x right,
  // y down, z toward camera) to scene axes (y up, figure facing the viewer).
  poll(nowMs) {
    if (!this.running || !this.landmarker || this.video.readyState < 2) return this.poses;
    if (this.video.currentTime === this.lastVideoTime) return this.poses;
    this.lastVideoTime = this.video.currentTime;
    const res = this.landmarker.detectForVideo(this.video, nowMs);
    const out = [];
    const world = res.worldLandmarks || [];
    const image = res.landmarks || [];
    for (let p = 0; p < world.length; p++) {
      const lm = world[p];
      if (!lm || lm.length < 33) continue;
      const pts = lm.map((l) => new THREE.Vector3(l.x, -l.y, -l.z));
      const hips = image[p] ? (image[p][23].x + image[p][24].x) / 2 : 0.5;
      const vis = (lm[23].visibility ?? 1) * (lm[11].visibility ?? 1);
      out.push({ pts, imageX: hips, score: vis });
    }
    if (out.length) this.lastDetectionAt = nowMs;
    this.poses = out;
    return out;
  }
}
