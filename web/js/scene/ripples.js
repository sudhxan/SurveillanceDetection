// ripples.js: expanding floor rings emitted where RF motion energy is sensed.
import * as THREE from 'three';

const GEO = new THREE.RingGeometry(0.96, 1, 56);
const LIFE = 1.6;

export class Ripples {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
  }

  emit(x, z, color) {
    const m = new THREE.Mesh(GEO, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false,
    }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.03, z);
    this.scene.add(m);
    this.items.push({ m, age: 0 });
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const r = this.items[i];
      r.age += dt;
      const p = Math.min(1, r.age / LIFE);
      const e = 1 - Math.pow(1 - p, 2); // ease-out
      r.m.scale.setScalar(0.2 + 2.4 * e);
      r.m.material.opacity = 0.5 * (1 - e);
      if (p >= 1) {
        this.scene.remove(r.m);
        r.m.material.dispose();
        this.items.splice(i, 1);
      }
    }
  }
}
