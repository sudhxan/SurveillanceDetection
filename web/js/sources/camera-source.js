// camera-source.js: measured body landmarks from the webcam.
//
// Runs MediaPipe PoseLandmarker (and, when enabled, HandLandmarker for finger
// joints) locally in the browser. Video frames never leave the page; only the
// resulting landmark coordinates are used. The wasm runtime is served by our
// own server from node_modules; model weights load from Google's public model
// bucket the first time (the browser caches them).

import { P, POSE_COUNT } from '../motion/landmarks.js';

const MP_BASE = '/vendor/mediapipe';
const MODELS = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
  heavy: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task',
  hand: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task',
};

/** MediaPipe world landmarks (x right, y down, z away) -> scene frame (y up, z toward camera). */
const toScene = (l) => ({ x: l.x, y: -l.y, z: -l.z, visibility: l.visibility ?? 1 });

export class CameraSource {
  /**
   * @param {HTMLVideoElement} video
   * @param {{ maxPeople?: number, model?: 'lite'|'full'|'heavy' }} [o]
   */
  constructor(video, { maxPeople = 2, model = 'full' } = {}) {
    this.video = video;
    this.maxPeople = maxPeople;
    this.model = MODELS[model] ? model : 'full';
    this.kind = 'camera';
    this.pose = null;
    this.hands = null;
    this.handsWanted = false;
    this.vision = null;
    this.fileset = null;
    this.running = false;
    this.lastVideoTime = -1;
    this.lastTs = 0;
    this.delegate = 'GPU';
  }

  get label() {
    return `Camera · ${this.model} model${this.hands ? ' + hands' : ''}`;
  }

  async loadRuntime() {
    if (this.fileset) return;
    this.vision = await import(`${MP_BASE}/vision_bundle.mjs`);
    this.fileset = await this.vision.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  }

  /** Create a task on the GPU, falling back to the CPU if WebGL is unavailable. */
  async createTask(Task, options) {
    try {
      return await Task.createFromOptions(this.fileset, { ...options, baseOptions: { ...options.baseOptions, delegate: this.delegate } });
    } catch (err) {
      if (this.delegate !== 'GPU') throw err;
      console.warn('GPU delegate failed, using CPU:', err);
      this.delegate = 'CPU';
      return Task.createFromOptions(this.fileset, { ...options, baseOptions: { ...options.baseOptions, delegate: 'CPU' } });
    }
  }

  async start() {
    await this.loadRuntime();
    this.pose ??= await this.createTask(this.vision.PoseLandmarker, {
      baseOptions: { modelAssetPath: MODELS[this.model] },
      runningMode: 'VIDEO',
      numPoses: this.maxPeople,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    if (this.handsWanted) await this.loadHands();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();
    this.running = true;
  }

  async loadHands() {
    if (this.hands) return;
    await this.loadRuntime();
    this.hands = await this.createTask(this.vision.HandLandmarker, {
      baseOptions: { modelAssetPath: MODELS.hand },
      runningMode: 'VIDEO',
      numHands: Math.min(4, this.maxPeople * 2),
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }

  /** Turn finger tracking on or off (loads the hand model on first use). */
  async setHands(on) {
    this.handsWanted = on;
    if (on) await this.loadHands();
  }

  stop() {
    this.running = false;
    const stream = this.video.srcObject;
    if (stream) for (const tr of stream.getTracks()) tr.stop();
    this.video.srcObject = null;
  }

  /**
   * Run detection on the newest video frame.
   * @returns {null | { t: number, people: object[], source: 'camera' }}
   *   null when there is no new frame since the last call.
   */
  poll(nowMs) {
    const v = this.video;
    if (!this.running || !this.pose || v.readyState < 2 || v.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = v.currentTime;
    const ts = Math.max(nowMs, this.lastTs + 1); // MediaPipe needs strictly increasing timestamps
    this.lastTs = ts;

    const res = this.pose.detectForVideo(v, ts);
    const people = [];
    const world = res.worldLandmarks ?? [];
    const image = res.landmarks ?? [];
    for (let i = 0; i < world.length; i++) {
      if (!world[i] || world[i].length < POSE_COUNT) continue;
      const w = world[i].map(toScene);
      const img = image[i]?.map((l) => ({ x: l.x, y: l.y, visibility: l.visibility ?? 1 }));
      const score = Math.min(w[P.hipL].visibility, w[P.shoulderL].visibility, w[P.shoulderR].visibility);
      people.push({ world: w, image: img, score, hands: {} });
    }

    if (this.handsWanted && this.hands && people.length) this.attachHands(this.hands.detectForVideo(v, ts), people);
    return { t: ts / 1000, people, source: 'camera' };
  }

  /**
   * Give each detected hand to the person whose pose wrist is nearest in the
   * image. Using the pose wrist (not MediaPipe's handedness label) also tells
   * us which of that person's hands it is, regardless of mirroring.
   */
  attachHands(res, people) {
    const hands = res.worldLandmarks ?? [];
    for (let h = 0; h < hands.length; h++) {
      const img = res.landmarks?.[h];
      if (!img || !hands[h]) continue;
      let best = null, bestD = 0.12;
      for (const person of people) {
        for (const side of ['L', 'R']) {
          const w = person.image?.[P[`wrist${side}`]];
          if (!w) continue;
          const d = Math.hypot(w.x - img[0].x, w.y - img[0].y);
          if (d < bestD) { bestD = d; best = { person, side }; }
        }
      }
      if (best && !best.person.hands[best.side]) {
        best.person.hands[best.side] = {
          world: hands[h].map(toScene),
          image: img.map((l) => ({ x: l.x, y: l.y })),
        };
      }
    }
  }
}
