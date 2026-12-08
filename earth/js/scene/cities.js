/**
 * 城市金色光点 + 拉近 DOM 双语标签层 (js/scene/cities.js)
 * - 160 个核心人口城市（不含任何国家名），单一 THREE.Points（1 个 draw call）
 * - 金色光点按人口权重缩放：严格在夜面温暖明亮，白天极淡
 * - 中文城市名 + 小号英文/拼音副名：预分配固定大小 DOM 池，每帧只改 transform: translate3d 与 opacity，
 *   拉近后才浮现，背面剔除 + 屏幕包围盒防重叠，桌面最多 14 个 / 手机最多 8 个。
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';
import { latLonToVec3 } from '../astro.js';

const VERTEX_SHADER = /* glsl */ `
  attribute float aWeight;

  uniform vec3 uSunDir;
  uniform float uPixelRatio;
  uniform float uZoomProgress;
  uniform float uOpacity;
  uniform float uDayNightMix;

  varying float vAlpha;
  varying float vNight;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 N = normalize(mat3(modelMatrix) * position);
    vec3 V = normalize(cameraPosition - worldPos.xyz);

    float ndotv = dot(N, V);
    float limbFade = smoothstep(0.02, 0.24, ndotv);

    float ndotl = dot(N, normalize(uSunDir));
    // 夜面 = 1，昼面 = 0（严格使用 1.0 - smoothstep(low, high, x)）
    float nightMask = (1.0 - smoothstep(-0.08, 0.10, ndotl)) * uDayNightMix; // V1.9 无昼夜金色夜灯淡出，只留极淡中性锚点
    vNight = nightMask;

    // 夜面明亮金色，昼面仅在拉近时保留极淡锚点 (~0.14)
    float daySubtle = mix(0.04, 0.16, uZoomProgress);
    float vis = mix(daySubtle, 0.95, nightMask);

    float basePx = (2.1 + 3.4 * aWeight) * mix(0.88, 1.25, uZoomProgress);
    gl_PointSize = basePx * uPixelRatio;
    vAlpha = vis * limbFade * uOpacity;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying float vAlpha;
  varying float vNight;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p) * 2.0;
    if (d > 1.0) discard;

    float core = 1.0 - smoothstep(0.0, 0.42, d);
    float halo = exp(-d * d * 2.8) * (1.0 - smoothstep(0.55, 1.0, d));

    vec3 nightGold = mix(vec3(1.0, 0.78, 0.40), vec3(1.0, 0.95, 0.82), core);
    vec3 dayNeutral = vec3(0.92, 0.93, 0.95);
    vec3 col = mix(dayNeutral, nightGold, vNight);

    float a = clamp(core * 0.95 + halo * 0.65, 0.0, 1.0) * vAlpha;
    gl_FragColor = vec4(col, a);
  }
`;

export function createCities(citiesJson, labelContainer, { maxLabels = 14 } = {}) {
  const rawList = citiesJson.cities || [];
  const count = rawList.length;

  const positions = new Float32Array(count * 3);
  const weights = new Float32Array(count);
  const R = CONFIG.camera.earthRadius * 1.0030;

  const entries = rawList.map(([zh, en, lat, lon, weight], idx) => {
    const pos = latLonToVec3(lat, lon, R);
    positions[idx * 3 + 0] = pos.x;
    positions[idx * 3 + 1] = pos.y;
    positions[idx * 3 + 2] = pos.z;
    weights[idx] = weight;
    return {
      idx,
      zh,
      en,
      lat,
      lon,
      weight,
      unitVec: new THREE.Vector3(pos.x / R, pos.y / R, pos.z / R),
      worldVec: new THREE.Vector3(pos.x, pos.y, pos.z),
      fadeAlpha: 0,
    };
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aWeight', new THREE.BufferAttribute(weights, 1));

  const uniforms = {
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uPixelRatio: { value: 1.0 },
    uZoomProgress: { value: 0.0 },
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
  points.renderOrder = 3;
  points.name = 'city-lights-points';

  // 预创建固定容量 DOM 池（最多 14 个），运行期零创建/销毁节点
  const POOL_SIZE = 14;
  const slots = [];
  if (labelContainer) {
    labelContainer.textContent = '';
    for (let i = 0; i < POOL_SIZE; i++) {
      const el = document.createElement('div');
      el.className = 'city-label';
      el.style.opacity = '0';
      el.style.transform = 'translate3d(-9999px, -9999px, 0)';

      const zhEl = document.createElement('span');
      zhEl.className = 'city-label__zh';
      const enEl = document.createElement('span');
      enEl.className = 'city-label__en';

      el.appendChild(zhEl);
      el.appendChild(enEl);
      labelContainer.appendChild(el);
      slots.push({ el, zhEl, enEl, cityIdx: -1, lastOpacity: 0 });
    }
  }

  let activeMaxLabels = Math.min(POOL_SIZE, maxLabels);
  const camDir = new THREE.Vector3();
  const toCam = new THREE.Vector3();
  const projVec = new THREE.Vector3();
  const visibleCandidates = [];
  const chosenBoxes = [];

  return {
    points,
    count,
    setMaxLabels(n) {
      activeMaxLabels = Math.min(POOL_SIZE, Math.max(0, n));
    },
    update({
      camera,
      sunDir,
      zoomFactor,
      zoomProgress,
      pixelRatio,
      viewportWidth,
      viewportHeight,
      dtSec,
      introOpacity = 1.0,
      labelOpacity = 1.0, // V1.8 城市名跟随航线开关（金色光点保留）
      dayNightMix = 0.0,
    }) {
      uniforms.uDayNightMix.value = dayNightMix;
      uniforms.uSunDir.value.copy(sunDir);
      uniforms.uPixelRatio.value = pixelRatio;
      uniforms.uZoomProgress.value = zoomProgress;
      uniforms.uOpacity.value = introOpacity;

      if (!slots.length) return;

      const zStart = CONFIG.transition.cityLabelsZoomStart;
      const zFull = CONFIG.transition.cityLabelsZoomFull;
      const globalLabelFade =
        zoomFactor <= zStart
          ? 0
          : Math.min(1, (zoomFactor - zStart) / Math.max(0.05, zFull - zStart)) *
            introOpacity *
            labelOpacity;

      if (globalLabelFade <= 0.005 || activeMaxLabels === 0) {
        for (let i = 0; i < slots.length; i++) {
          const s = slots[i];
          if (s.lastOpacity !== 0) {
            s.el.style.opacity = '0';
            s.el.style.transform = 'translate3d(-9999px, -9999px, 0)';
            s.lastOpacity = 0;
            s.cityIdx = -1;
          }
        }
        for (let i = 0; i < entries.length; i++) entries[i].fadeAlpha = 0;
        return;
      }

      camDir.copy(camera.position).normalize();
      visibleCandidates.length = 0;

      // 屏幕安全边距（避开左上 HUD 与底部按钮区）
      const padX = 46;
      const padTop = 76;
      const padBottom = 92;

      for (let i = 0; i < entries.length; i++) {
        const c = entries[i];
        // 严格剔除地球背面及近地平线边缘城市
        toCam.subVectors(camera.position, c.worldVec).normalize();
        const ndotv = c.unitVec.dot(toCam);
        if (ndotv < 0.40) {
          c.fadeAlpha = Math.max(0, c.fadeAlpha - dtSec * 5.0);
          continue;
        }

        projVec.copy(c.worldVec).project(camera);
        if (projVec.z < -1 || projVec.z > 1) continue;

        const sx = (projVec.x * 0.5 + 0.5) * viewportWidth;
        const sy = (-projVec.y * 0.5 + 0.5) * viewportHeight;
        if (sx < padX || sx > viewportWidth - padX || sy < padTop || sy > viewportHeight - padBottom) {
          c.fadeAlpha = Math.max(0, c.fadeAlpha - dtSec * 5.0);
          continue;
        }

        // 综合人口权重 + 视角中心强偏置 + 已显示防闪烁微弱加分
        const centerAlign = Math.max(0, c.unitVec.dot(camDir));
        const stickyBonus = c.fadeAlpha > 0.2 ? 0.06 : 0;
        const rankScore = c.weight * 0.44 + Math.pow(centerAlign, 3.8) * 0.68 + stickyBonus;

        visibleCandidates.push({ city: c, sx, sy, ndotv, rankScore });
      }

      visibleCandidates.sort((a, b) => b.rankScore - a.rankScore);

      chosenBoxes.length = 0;
      const selected = [];
      const BOX_HALF_W = 44;
      const BOX_HALF_H = 18;

      for (let i = 0; i < visibleCandidates.length && selected.length < activeMaxLabels; i++) {
        const cand = visibleCandidates[i];
        let overlap = false;
        for (let j = 0; j < chosenBoxes.length; j++) {
          const b = chosenBoxes[j];
          if (
            Math.abs(cand.sx - b.sx) < BOX_HALF_W * 2 &&
            Math.abs(cand.sy - b.sy) < BOX_HALF_H * 2
          ) {
            overlap = true;
            break;
          }
        }
        if (overlap) continue;
        chosenBoxes.push(cand);
        selected.push(cand);
      }

      const selectedSet = new Set(selected.map((s) => s.city.idx));
      for (let i = 0; i < entries.length; i++) {
        const c = entries[i];
        if (selectedSet.has(c.idx)) {
          c.fadeAlpha = Math.min(1, c.fadeAlpha + dtSec * 4.5);
        } else {
          c.fadeAlpha = Math.max(0, c.fadeAlpha - dtSec * 5.5);
        }
      }

      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const item = selected[i];
        if (!item) {
          if (slot.lastOpacity !== 0) {
            slot.el.style.opacity = '0';
            slot.el.style.transform = 'translate3d(-9999px, -9999px, 0)';
            slot.lastOpacity = 0;
            slot.cityIdx = -1;
          }
          continue;
        }
        const { city, sx, sy, ndotv } = item;
        if (slot.cityIdx !== city.idx) {
          slot.zhEl.textContent = city.zh;
          slot.enEl.textContent = city.en;
          slot.cityIdx = city.idx;
        }
        const limbSoft = Math.min(1, (ndotv - 0.40) / 0.20);
        const op = +(globalLabelFade * city.fadeAlpha * limbSoft).toFixed(3);
        const tx = Math.round(sx * 2) / 2;
        const ty = Math.round((sy - 8) * 2) / 2;
        slot.el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        if (Math.abs(slot.lastOpacity - op) > 0.005) {
          slot.el.style.opacity = String(op);
          slot.lastOpacity = op;
        }
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      if (labelContainer) labelContainer.textContent = '';
    },
  };
}
