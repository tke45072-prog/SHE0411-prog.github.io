/**
 * 双层克制大气层 (js/scene/atmosphere.js)
 * 1. 内层贴边薄瑞利蓝光 (Fresnel)：向阳侧自然明亮，背阳侧严格保留 25%，无霓虹感。
 * 2. 外层收敛外光环 (BackSide)：最大不透明度严格 <= 0.16，拉近时平滑淡出 (1.0 - smoothstep)。
 * 共 2 个 draw call。
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';

const INNER_VERT = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const INNER_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uOpacity;
  uniform float uDayNightMix;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float viewDot = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(1.0 - viewDot, 3.8);

    // 向阳侧 1.0，背阳侧保留 25%
    float sunFacing = mix(1.0, smoothstep(-0.35, 0.45, dot(N, L)), uDayNightMix); // V1.9 无昼夜大气整圈均匀
    float dayNightScale = mix(0.25, 1.0, sunFacing);

    // 真实高层大气散射淡蓝白，拒绝荧光青/霓虹蓝
    vec3 dayAtmo = vec3(0.42, 0.66, 0.96);
    vec3 twilightHint = vec3(0.62, 0.72, 0.92);
    vec3 col = mix(twilightHint, dayAtmo, sunFacing);

    float alpha = fresnel * dayNightScale * 0.46 * uOpacity;
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

const OUTER_VERT = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OUTER_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uZoomProgress;
  uniform float uOpacity;
  uniform float uDayNightMix;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // BackSide 球壳上 dot(-N, V) 从球面边缘 (~0.52) 到外圈边缘 (0.0) 递减
    float rim = clamp(dot(-N, V), 0.0, 1.0);
    float halo = smoothstep(0.02, 0.46, rim) * (1.0 - smoothstep(0.46, 0.68, rim));

    float sunWeight = mix(1.0, mix(0.25, 1.0, smoothstep(-0.30, 0.50, dot(N, L))), uDayNightMix);
    // 拉近时外光环平滑淡出（严格使用 1.0 - smoothstep(low, high, x)）
    float zoomFade = 1.0 - smoothstep(${CONFIG.transition.outerHaloFade[0].toFixed(2)}, ${CONFIG.transition.outerHaloFade[1].toFixed(2)}, uZoomProgress);

    // 最大不透明度严格受限于 <= 0.16
    float alpha = min(0.16, halo * sunWeight * 0.16) * zoomFade * uOpacity;
    vec3 col = vec3(0.40, 0.64, 0.95);
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

export function createAtmosphere({ segments = [96, 72] } = {}) {
  const wSeg = Math.max(64, Math.round(segments[0] * 0.75));
  const hSeg = Math.max(48, Math.round(segments[1] * 0.75));

  const innerGeo = new THREE.SphereGeometry(CONFIG.camera.earthRadius * 1.014, wSeg, hSeg);
  const innerUniforms = {
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uOpacity: { value: 0.0 },
    uDayNightMix: { value: 0.0 },
  };
  const innerMat = new THREE.ShaderMaterial({
    vertexShader: INNER_VERT,
    fragmentShader: INNER_FRAG,
    uniforms: innerUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    depthWrite: false,
    depthTest: true,
  });
  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  innerMesh.renderOrder = 5;
  innerMesh.name = 'atmosphere-inner';

  const outerGeo = new THREE.SphereGeometry(CONFIG.camera.earthRadius * 1.145, wSeg, hSeg);
  const outerUniforms = {
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uZoomProgress: { value: 0.0 },
    uOpacity: { value: 0.0 },
    uDayNightMix: { value: 0.0 },
  };
  const outerMat = new THREE.ShaderMaterial({
    vertexShader: OUTER_VERT,
    fragmentShader: OUTER_FRAG,
    uniforms: outerUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
  });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.renderOrder = -5;
  outerMesh.name = 'atmosphere-outer';

  const group = new THREE.Group();
  group.add(outerMesh);
  group.add(innerMesh);

  return {
    group,
    update({ sunDir, zoomProgress, introOpacity = 1.0, dayNightMix = 0.0 }) {
      innerUniforms.uDayNightMix.value = dayNightMix;
      outerUniforms.uDayNightMix.value = dayNightMix;
      innerUniforms.uSunDir.value.copy(sunDir);
      innerUniforms.uOpacity.value = introOpacity;
      outerUniforms.uSunDir.value.copy(sunDir);
      outerUniforms.uZoomProgress.value = zoomProgress;
      outerUniforms.uOpacity.value = introOpacity;
      outerMesh.visible = zoomProgress < 0.62 && introOpacity > 0.005;
    },
    dispose() {
      innerGeo.dispose();
      innerMat.dispose();
      outerGeo.dispose();
      outerMat.dispose();
    },
  };
}
