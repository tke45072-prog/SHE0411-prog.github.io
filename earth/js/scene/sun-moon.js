/**
 * 真实太阳与真实月相模块 (js/scene/sun-moon.js)
 * - 太阳：位于真实太阳方向 (48R) 的朝向镜头四边形，三层径向渐变（白核 + 暖白内晕 + 极淡外晕），无镜头光斑；
 *   当从相机看向太阳的视线被地球球体遮挡时，按 0.25s 连续平滑淡出/恢复。
 * - 月亮：NASA SVS CGI Moon Kit 1024x512 月面图，置于真实月球方向、距离压缩至 7R、半径 0.12；
 *   月面本初子午线正面朝向地球（潮汐锁定近似），在世界空间被同一个真实太阳向量照亮，自然呈现精确月相。
 * 共 2 个 draw call。
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';

const SUN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SUN_FRAG = /* glsl */ `
  uniform float uVisibility;
  varying vec2 vUv;

  void main() {
    if (uVisibility <= 0.002) discard;
    vec2 p = (vUv - vec2(0.5)) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    // 第一层：致密白核
    float core = 1.0 - smoothstep(0.0, 0.13, r);
    // 第二层：暖白内晕
    float innerHalo = exp(-r * 6.2) * (1.0 - smoothstep(0.45, 0.95, r));
    // 第三层：极淡收敛外晕
    float outerHalo = exp(-r * 2.6) * (1.0 - smoothstep(0.35, 1.0, r)) * 0.22;

    vec3 col =
      vec3(1.0, 1.0, 0.99) * core * 1.15 +
      vec3(1.0, 0.95, 0.85) * innerHalo * 0.78 +
      vec3(1.0, 0.91, 0.78) * outerHalo;

    float alpha = clamp(core + innerHalo * 0.82 + outerHalo, 0.0, 1.0) * uVisibility;
    gl_FragColor = vec4(col * uVisibility, alpha);
  }
`;

const MOON_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const MOON_FRAG = /* glsl */ `
  uniform sampler2D uMoonMap;
  uniform vec3 uSunDir;
  uniform float uOpacity;

  varying vec2 vUv;
  varying vec3 vWorldNormal;

  void main() {
    vec2 sampleUv = vec2(vUv.x, 1.0 - vUv.y);
    vec3 albedo = texture2D(uMoonMap, sampleUv).rgb;

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    float ndotl = dot(N, L);

    // 月球无大气，晨昏线比地球更干脆（带微弱 Oren-Nayar 粉尘漫射感）
    float lit = smoothstep(-0.035, 0.065, ndotl) * pow(max(ndotl, 0.0), 0.72);
    // 暗面保留约 1.8% 地球反照（灰光），使新月/蛾眉月轮廓真实可见但不抢镜
    float earthshine = 0.018;

    vec3 finalCol = albedo * (earthshine + lit * 1.18);
    gl_FragColor = vec4(finalCol, uOpacity);
  }
`;

const SUN_DIST = 48.0;
const MOON_DIST = 7.0;
const MOON_RADIUS = 0.12;

export function createSunAndMoon({ moonTex }) {
  // 太阳四边形
  const sunGeo = new THREE.PlaneGeometry(7.6, 7.6);
  const sunUniforms = {
    uVisibility: { value: 1.0 },
  };
  const sunMat = new THREE.ShaderMaterial({
    vertexShader: SUN_VERT,
    fragmentShader: SUN_FRAG,
    uniforms: sunUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
  });
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.renderOrder = -15;
  sunMesh.name = 'sun-billboard';

  // 月亮球体
  const moonGeo = new THREE.SphereGeometry(MOON_RADIUS, 48, 32);
  const moonUniforms = {
    uMoonMap: { value: moonTex },
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uOpacity: { value: 0.0 },
  };
  const moonMat = new THREE.ShaderMaterial({
    vertexShader: MOON_VERT,
    fragmentShader: MOON_FRAG,
    uniforms: moonUniforms,
    transparent: true,
    depthWrite: true,
    depthTest: true,
  });
  const moonMesh = new THREE.Mesh(moonGeo, moonMat);
  moonMesh.renderOrder = -10;
  moonMesh.name = 'moon-sphere';

  const group = new THREE.Group();
  group.add(sunMesh);
  group.add(moonMesh);

  let sunOccAlpha = 1.0;
  const tmpRay = new THREE.Vector3();
  const tmpX = new THREE.Vector3();
  const tmpY = new THREE.Vector3();
  const tmpZ = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const rotMat = new THREE.Matrix4();

  function isRayBlockedByEarth(camPos, targetPos) {
    tmpRay.subVectors(targetPos, camPos);
    const segLen = tmpRay.length();
    if (segLen < 1e-4) return false;
    tmpRay.divideScalar(segLen);
    // 球心在原点 (0,0,0)，投影参数 t = -dot(camPos, rayDir)
    const t = -camPos.dot(tmpRay);
    if (t <= 0 || t >= segLen) return false;
    const closestDistSq = camPos.lengthSq() - t * t;
    const r = CONFIG.camera.earthRadius * 0.992;
    return closestDistSq < r * r;
  }

  return {
    group,
    sunMesh,
    moonMesh,
    update({ sunDir, moonDir, camera, dtSec, introOpacity = 1.0 }) {
      // 1. 太阳位置、朝向相机与 0.25s 遮挡淡入淡出
      sunMesh.position.copy(sunDir).multiplyScalar(SUN_DIST);
      sunMesh.quaternion.copy(camera.quaternion);

      const blocked = isRayBlockedByEarth(camera.position, sunMesh.position);
      const targetVis = blocked ? 0.0 : 1.0;
      const step = Math.min(1.0, dtSec / Math.max(0.05, CONFIG.animation.sunOccludeFadeSec));
      if (sunOccAlpha < targetVis) {
        sunOccAlpha = Math.min(targetVis, sunOccAlpha + step);
      } else if (sunOccAlpha > targetVis) {
        sunOccAlpha = Math.max(targetVis, sunOccAlpha - step);
      }
      sunUniforms.uVisibility.value = sunOccAlpha * introOpacity;
      sunMesh.visible = sunUniforms.uVisibility.value > 0.002;

      // 2. 月球位置 (7R) 与潮汐锁定朝向（SphereGeometry +X 即月面经度 0° 正对地球）
      moonMesh.position.copy(moonDir).multiplyScalar(MOON_DIST);
      tmpX.copy(moonDir).negate().normalize(); // 指向地球中心
      tmpZ.crossVectors(tmpX, worldUp);
      if (tmpZ.lengthSq() < 1e-5) tmpZ.set(0, 0, 1);
      else tmpZ.normalize();
      tmpY.crossVectors(tmpZ, tmpX).normalize();
      rotMat.makeBasis(tmpX, tmpY, tmpZ);
      moonMesh.quaternion.setFromRotationMatrix(rotMat);

      moonUniforms.uSunDir.value.copy(sunDir);
      moonUniforms.uOpacity.value = introOpacity;
      const needTrans = introOpacity < 0.999;
      if (moonMat.transparent !== needTrans) {
        moonMat.transparent = needTrans;
        moonMat.needsUpdate = true;
      }
    },
    dispose() {
      sunGeo.dispose();
      sunMat.dispose();
      moonGeo.dispose();
      moonMat.dispose();
    },
  };
}
