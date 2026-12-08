/**
 * 纬线成行陆地点阵层 (js/scene/dots.js)
 * - 从离线生成的紧凑二进制 dots_desktop.bin (~5万点) / dots_mobile.bin (~2.5万点) 解码至单一 THREE.Points（1 个 draw call）
 * - 包含海南、台湾、南海诸岛等必保岛礁标记
 * - 拉近连续淡入，点径 1.4 -> 2.6 px 随拉近连续放大
 * - 夜面自动压暗，城市群附近按预烘焙 warmth 偏暖金
 * - 屏幕投影行距过密或掠射角过低时自动淡化（消除摩尔纹）
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';
import { latLonToVec3 } from '../astro.js';

const VERTEX_SHADER = /* glsl */ `
  attribute float aWarmth;
  attribute float aKeepRatio;

  uniform vec3 uSunDir;
  uniform float uZoomProgress;
  uniform float uPixelRatio;
  uniform float uViewportHeight;
  uniform float uFovTanHalf;
  uniform float uRowArcRad;
  uniform float uActiveRatio;
  uniform float uOpacity;
  uniform float uDayNightMix;

  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (aKeepRatio > uActiveRatio) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      vColor = vec3(0.0);
      return;
    }

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 N = normalize(mat3(modelMatrix) * position);
    vec3 toCam = cameraPosition - worldPos.xyz;
    float camDist = length(toCam);
    vec3 V = toCam / max(camDist, 1e-4);

    // 掠射角与背面柔和淡出
    float ndotv = dot(N, V);
    float limbFade = smoothstep(0.04, 0.30, ndotv);

    // 屏幕像素行间距估算：防摩尔纹（行距投影 < 2.2px 时自动压低透明度）
    float pxPerWorld = (uViewportHeight * 0.5) / max(camDist * uFovTanHalf, 1e-4);
    float projectedSpacingPx = uRowArcRad * pxPerWorld * max(ndotv, 0.15);
    float antiMoire = smoothstep(1.35, 3.10, projectedSpacingPx);

    // 拉近淡入曲线（总览保留一丝若隐若现肌理或平滑浮现）
    float zoomIn = smoothstep(${CONFIG.transition.dotsFadeIn[0].toFixed(2)}, ${CONFIG.transition.dotsFadeIn[1].toFixed(2)}, uZoomProgress);

    // 昼夜与城市暖度着色
    float ndotl = dot(N, normalize(uSunDir));
    float dayFactor = mix(1.0, smoothstep(-0.10, 0.14, ndotl), uDayNightMix); // V1.9 无昼夜点阵整球昼面色

    vec3 dayNeutral = vec3(0.84, 0.88, 0.91);
    vec3 nightDim = vec3(0.20, 0.25, 0.32);
    vec3 nightUrbanWarm = vec3(0.95, 0.72, 0.42);
    vec3 nightCol = mix(nightDim, nightUrbanWarm, aWarmth * 0.88);

    vColor = mix(nightCol, dayNeutral, dayFactor);
    float nightVisibility = mix(0.42 + 0.52 * aWarmth, 0.88, dayFactor);

    vAlpha = zoomIn * limbFade * (0.28 + 0.72 * antiMoire) * nightVisibility * uOpacity;

    float sizeCssPx = mix(${CONFIG.transition.dotSizePx[0].toFixed(2)}, ${CONFIG.transition.dotSizePx[1].toFixed(2)}, uZoomProgress);
    gl_PointSize = sizeCssPx * uPixelRatio;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (vAlpha <= 0.003) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float r2 = dot(p, p);
    if (r2 > 0.25) discard;
    // 柔和圆点抗锯齿边缘
    float edge = 1.0 - smoothstep(0.11, 0.25, r2);
    gl_FragColor = vec4(vColor, vAlpha * edge);
  }
`;

export function createLandDots(uint8, { isMobile = false } = {}) {
  const dv = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
  const magic =
    String.fromCharCode(uint8[0], uint8[1], uint8[2], uint8[3]);
  if (magic !== 'DOTS') {
    throw new Error(`陆地点阵数据头错误: ${magic}`);
  }
  const count = dv.getUint32(4, true);

  const positions = new Float32Array(count * 3);
  const warmthArr = new Float32Array(count);
  const keepRatioArr = new Float32Array(count);

  const R = CONFIG.camera.earthRadius * 1.0018;
  const tmp = { x: 0, y: 0, z: 0 };

  for (let i = 0; i < count; i++) {
    const off = 8 + i * 6;
    const latDeg = (dv.getInt16(off + 0, true) / 32767) * 90;
    const lonDeg = (dv.getInt16(off + 2, true) / 32767) * 180;
    const warmth = dv.getUint8(off + 4) / 255;
    const islandFlag = dv.getUint8(off + 5);

    const v = latLonToVec3(latDeg, lonDeg, R);
    positions[i * 3 + 0] = v.x;
    positions[i * 3 + 1] = v.y;
    positions[i * 3 + 2] = v.z;
    warmthArr[i] = warmth;
    // 必保海岛点 keepRatio = 0.0，即使性能降档减点也永远保留南海诸岛/台湾/海南等海岛！
    keepRatioArr[i] = islandFlag > 0 ? 0.0 : ((i * 2654435761) >>> 0) / 4294967295;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aWarmth', new THREE.BufferAttribute(warmthArr, 1));
  geometry.setAttribute('aKeepRatio', new THREE.BufferAttribute(keepRatioArr, 1));

  // 行间距弧度（桌面 ~0.484° = 0.00845 rad，手机 ~0.688° = 0.0120 rad）
  const rowArcRad = ((isMobile ? 0.688 : 0.484) * Math.PI) / 180;
  const fovTanHalf = Math.tan(((CONFIG.camera.fovDeg * 0.5) * Math.PI) / 180);

  const uniforms = {
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uZoomProgress: { value: 0.0 },
    uPixelRatio: { value: 1.0 },
    uViewportHeight: { value: 844 },
    uFovTanHalf: { value: fovTanHalf },
    uRowArcRad: { value: rowArcRad },
    uActiveRatio: { value: 1.0 },
    uOpacity: { value: 0.0 },
    uDayNightMix: { value: 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });

  const points = new THREE.Points(geometry, material);
  points.renderOrder = 2;
  points.name = 'land-dots';

  return {
    points,
    count,
    update({ sunDir, zoomProgress, pixelRatio, viewportHeight, activeRatio = 1.0, introOpacity = 1.0, dayNightMix = 0.0 }) {
      uniforms.uDayNightMix.value = dayNightMix;
      uniforms.uSunDir.value.copy(sunDir);
      uniforms.uZoomProgress.value = zoomProgress;
      uniforms.uPixelRatio.value = pixelRatio;
      uniforms.uViewportHeight.value = viewportHeight;
      uniforms.uActiveRatio.value = activeRatio;
      uniforms.uOpacity.value = introOpacity;
      points.visible = zoomProgress > 0.03 && introOpacity > 0.01;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
