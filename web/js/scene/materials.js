// materials.js: the holographic body material with a view-dependent rim glow.
import * as THREE from 'three';

/**
 * MeshStandardMaterial plus a Fresnel rim term: edges facing away from the
 * camera glow, which reads as a hologram and keeps limbs legible against a
 * dark scene. `userData.rim` holds the uniforms so heat can recolor it.
 */
export function createBodyMaterial(color, { opacity = 0.85, rimStrength = 0.75 } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive: new THREE.Color(color).multiplyScalar(0.16),
    roughness: 0.42,
    metalness: 0.1,
    transparent: true,
    opacity,
    depthWrite: true,
  });
  mat.userData.baseOpacity = opacity;
  mat.userData.baseColor = new THREE.Color(color);
  mat.userData.rim = {
    rimColor: { value: new THREE.Color(color) },
    rimStrength: { value: rimStrength },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, mat.userData.rim);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor;\nuniform float rimStrength;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float facing = abs(dot(normalize(vViewPosition), normal));
          totalEmissiveRadiance += rimColor * pow(1.0 - facing, 2.4) * rimStrength;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'body-rim';
  return mat;
}

/** Bright unlit material for joints, visors and other accents. */
export function createGlowMaterial(color, opacity = 0.95) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  mat.userData.baseOpacity = opacity;
  mat.userData.baseColor = new THREE.Color(color);
  return mat;
}
