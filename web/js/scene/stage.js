// stage.js: renderer, lights, post-processing, labels and the camera director.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { COLORS } from '../core/palette.js';

const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

export class Stage {
  /**
   * @param {HTMLElement} container  element that receives the WebGL canvas
   * @param {HTMLElement} labelLayer element that receives CSS2D labels
   */
  constructor(container, labelLayer) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer({ element: labelLayer });
    this.labels.setSize(innerWidth, innerHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.bg);
    this.scene.fog = new THREE.Fog(COLORS.bg, 16, 40);

    this.camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2.02;
    this.controls.minDistance = 0.8;
    this.controls.maxDistance = 30;

    this.addLights();

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.42, 0.45, 0.8);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.view = 'house';
    this.subject = null;
    this.houseTarget = new THREE.Vector3();
    this.houseOffset = new THREE.Vector3(-7, 8, 7);
    this.bodyOffset = new THREE.Vector3(0.95, 0.35, 2.5);
    this.transition = null;
    this.onViewChange = null;

    addEventListener('resize', () => this.resize());
  }

  addLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x9fd8ff, 0x0a121c, 0.75));
    const key = new THREE.DirectionalLight(0xbfe6ff, 1.5);
    key.position.set(6, 12, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    key.shadow.bias = -0.0004;
    s.add(key);
    s.add(key.target);
    this.keyLight = key;
    const rim = new THREE.PointLight(COLORS.green, 0.6, 26);
    rim.position.set(2, 4, 8);
    s.add(rim);
  }

  /** Frame the whole floor plan. */
  setHouse(cfg) {
    this.houseTarget.set(cfg.width / 2, 0.6, cfg.depth / 2);
    this.houseOffset.set(-6.5, 8.2, cfg.depth / 2 + 6.5);
    this.keyLight.target.position.copy(this.houseTarget);
    this.keyLight.position.copy(this.houseTarget).add(new THREE.Vector3(5, 12, 3));
    this.controls.target.copy(this.houseTarget);
    this.camera.position.copy(this.houseTarget).add(this.houseOffset);
  }

  /**
   * Switch between the floor-plan overview and a close follow camera.
   * @param {'house'|'body'} view
   */
  setView(view) {
    if (view === this.view) return;
    this.view = view;
    this.transition = {
      t: 0,
      dur: 1.1,
      fromTarget: this.controls.target.clone(),
      fromOffset: this.camera.position.clone().sub(this.controls.target),
      toOffset: (view === 'body' ? this.bodyOffset : this.houseOffset).clone(),
    };
    this.onViewChange?.(view);
  }

  /** Object to follow in body view (its chest is the orbit target). */
  setSubject(obj) {
    this.subject = obj;
  }

  goalTarget(out) {
    if (this.view === 'body' && this.subject) {
      this.subject.getWorldPosition(out);
      out.y += 0.3;
      return out;
    }
    return out.copy(this.houseTarget);
  }

  update(dt) {
    const goal = this.goalTarget(_goal);
    if (this.transition) {
      const tr = this.transition;
      tr.t += dt;
      const p = ease(Math.min(1, tr.t / tr.dur));
      _off.copy(tr.fromOffset).lerp(tr.toOffset, p);
      this.controls.target.copy(tr.fromTarget).lerp(goal, p);
      this.camera.position.copy(this.controls.target).add(_off);
      if (tr.t >= tr.dur) this.transition = null;
    } else if (this.view === 'body') {
      // Follow the subject but keep whatever orbit the user chose.
      _off.copy(this.camera.position).sub(this.controls.target);
      this.controls.target.lerp(goal, 1 - Math.exp(-dt * 5));
      this.camera.position.copy(this.controls.target).add(_off);
    }
    this.controls.update();
  }

  render() {
    this.composer.render();
    this.labels.render(this.scene, this.camera);
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
    this.composer.setSize(innerWidth, innerHeight);
    this.labels.setSize(innerWidth, innerHeight);
  }
}

const _goal = new THREE.Vector3();
const _off = new THREE.Vector3();
