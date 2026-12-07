/**
 * HYG 真实星空层 (js/scene/stars.js)
 * - 视星等 <= 6.5（8,920 颗真实恒星），单一 THREE.Points（1 个 draw call）
 * - 色指数转低饱和度 RGB（离线已压至 <= 27%）
 * - 仅最亮 40 颗做 ±6% 极慢正弦呼吸，其余完全静止
 * - 按实时格林尼治恒星时 (GAST) 旋转对齐真实星空方向
 */
import * as THREE from '../../vendor/three.module.js';

const VERTEX_SHADER = /* glsl */ `
  attribute float aMag;
  attribute vec3 aColor;
  attribute float aTwinklePhase;

  uniform float uPixelRatio;
  uniform float uTimeSec;
  uniform float uOpacity;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // 视星等 [-1.46 .. 6.5] 映射点径与亮度（亮星明显、暗星细腻如微尘）
    float lum = clamp(pow(10.0, -0.34 * (aMag - 1.2)), 0.06, 2.2);
    float baseAlpha = clamp(0.14 + 0.78 * smoothstep(6.55, 0.2, aMag), 0.12, 0.96);

    // 仅 aTwinklePhase > 0 的最亮 40 颗星做 ±6% 极慢呼吸（周期约 9 秒）
    float breath = aTwinklePhase > 0.0
      ? (1.0 + 0.06 * sin(uTimeSec * 0.70 + aTwinklePhase))
      : 1.0;

    float ptPx = clamp(0.85 + 1.85 * smoothstep(5.8, -0.8, aMag), 0.85, 2.95);
    gl_PointSize = ptPx * uPixelRatio;
    vColor = aColor * min(1.15, 0.82 + 0.18 * lum);
    vAlpha = baseAlpha * breath * uOpacity;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p) * 2.0;
    if (d > 1.0) discard;
    // 高斯式柔核，无十字星芒模板味
    float falloff = exp(-d * d * 3.2) * (1.0 - smoothstep(0.65, 1.0, d));
    gl_FragColor = vec4(vColor, vAlpha * falloff);
  }
`;

export function createStarfield(uint8) {
  const dv = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
  const magic = String.fromCharCode(uint8[0], uint8[1], uint8[2], uint8[3]);
  if (magic !== 'STAR') {
    throw new Error(`星表文件头错误: ${magic}`);
  }
  const count = dv.getUint32(4, true);

  const positions = new Float32Array(count * 3);
  const mags = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const twinkles = new Float32Array(count);

  const R_SKY = 72.0;
  const TWO_PI = Math.PI * 2;
  const HALF_PI = Math.PI / 2;

  for (let i = 0; i < count; i++) {
    const off = 8 + i * 12;
    const ra = (dv.getUint16(off + 0, true) / 65535) * TWO_PI;
    const dec = (dv.getInt16(off + 2, true) / 32767) * HALF_PI;
    const mag = dv.getInt16(off + 4, true) / 1000;
    const r = dv.getUint8(off + 6) / 255;
    const g = dv.getUint8(off + 7) / 255;
    const b = dv.getUint8(off + 8) / 255;
    const twSeed = dv.getUint8(off + 9);

    const cosDec = Math.cos(dec);
    // J2000 天球直角坐标（GAST=0 时 RA=0 对齐 +X，RA=90° 对齐 -Z）
    positions[i * 3 + 0] = R_SKY * cosDec * Math.cos(ra);
    positions[i * 3 + 1] = R_SKY * Math.sin(dec);
    positions[i * 3 + 2] = -R_SKY * cosDec * Math.sin(ra);

    mags[i] = mag;
    colors[i * 3 + 0] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
    twinkles[i] = twSeed > 0 ? (twSeed / 255) * TWO_PI : 0.0;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aMag', new THREE.BufferAttribute(mags, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aTwinklePhase', new THREE.BufferAttribute(twinkles, 1));

  const uniforms = {
    uPixelRatio: { value: 1.0 },
    uTimeSec: { value: 0.0 },
    uOpacity: { value: 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
  });

  const points = new THREE.Points(geometry, material);
  points.renderOrder = -20;
  points.frustumCulled = false;
  points.name = 'hyg-stars';

  return {
    points,
    count,
    update({ gastRad, timeSec, pixelRatio, opacity = 1.0 }) {
      // 绕地球自转轴 Y 旋转 -GAST，使天球赤经与地球固连经度严丝合缝
      points.rotation.y = -gastRad;
      uniforms.uTimeSec.value = timeSec;
      uniforms.uPixelRatio.value = pixelRatio;
      uniforms.uOpacity.value = opacity;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
