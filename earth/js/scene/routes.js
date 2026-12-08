/**
 * 真实大圆弧航线层 (js/scene/routes.js)
 * - 数据来自 WhatFliesWhere routes.csv (CC BY 4.0) 36 枢纽去重真实航线
 * - 全部航线合并为单个 THREE.LineSegments（仅 1 个 draw call）
 * - 总览仅显示核心 12 条，拉近连续增至手机 60 条 / 桌面 120 条
 * - 弧高随航程距离自然隆起，地球深度缓冲自动遮挡背面部分，V1 写实克制不做流光
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';
import { latLonToVec3 } from '../astro.js';

const VERTEX_SHADER = /* glsl */ `
  attribute float aRouteIndex;
  attribute float aArcT;

  uniform float uVisibleCount;
  uniform float uOpacity;
  uniform float uZoomProgress;

  varying float vAlpha;

  void main() {
    // 第 aRouteIndex 条航线在 uVisibleCount 增长过程中平滑浮现（每条跨度 1.5 个单位过渡，不硬跳）
    float reveal = 1.0 - smoothstep(uVisibleCount - 1.2, uVisibleCount + 0.4, aRouteIndex);
    if (reveal <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    // 起降两端柔和收细渐隐
    float endFade = smoothstep(0.0, 0.12, aArcT) * (1.0 - smoothstep(0.88, 1.0, aArcT));
    // 核心前 12 条略清晰一点，后续支线更纤细克制
    float tierWeight = aRouteIndex < 12.0 ? 0.36 : mix(0.14, 0.26, uZoomProgress);

    vAlpha = reveal * (0.22 + 0.78 * endFade) * tierWeight * uOpacity;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;
    // 克制暖银白航线色调（无廉价青色霓虹）
    vec3 col = vec3(0.86, 0.89, 0.94);
    gl_FragColor = vec4(col, vAlpha);
  }
`;

function slerpUnit(a, b, t) {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  const omega = Math.acos(dot);
  if (omega < 1e-4) {
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    };
  }
  const sinO = Math.sin(omega);
  const s0 = Math.sin((1 - t) * omega) / sinO;
  const s1 = Math.sin(t * omega) / sinO;
  return {
    x: a.x * s0 + b.x * s1,
    y: a.y * s0 + b.y * s1,
    z: a.z * s0 + b.z * s1,
  };
}

export function createFlightRoutes(routesData, { maxRoutes = 120 } = {}) {
  const list = (routesData.routes || []).slice(0, 120);
  const SEGMENTS_PER_ROUTE = 44;
  const totalVerts = list.length * SEGMENTS_PER_ROUTE * 2;

  const positions = new Float32Array(totalVerts * 3);
  const routeIdxArr = new Float32Array(totalVerts);
  const arcTArr = new Float32Array(totalVerts);

  const baseR = CONFIG.camera.earthRadius * 1.0032;
  let ptr = 0;

  for (let r = 0; r < list.length; r++) {
    const [, , lat1, lon1, lat2, lon2, distKm] = list[r];
    const pStart = latLonToVec3(lat1, lon1, 1.0);
    const pEnd = latLonToVec3(lat2, lon2, 1.0);

    // 弧顶高度随真实大圆航程平滑递增 (0.016R ~ 0.125R)
    const distRatio = Math.min(1.0, Math.max(0.05, distKm / 13500));
    const peakLift = 0.014 + Math.pow(distRatio, 0.85) * 0.112;

    let prevX = 0, prevY = 0, prevZ = 0;
    for (let s = 0; s <= SEGMENTS_PER_ROUTE; s++) {
      const t = s / SEGMENTS_PER_ROUTE;
      const u = slerpUnit(pStart, pEnd, t);
      const lift = Math.sin(Math.PI * t) * peakLift;
      const rad = baseR + lift;
      const x = u.x * rad;
      const y = u.y * rad;
      const z = u.z * rad;

      if (s > 0) {
        positions[ptr * 3 + 0] = prevX;
        positions[ptr * 3 + 1] = prevY;
        positions[ptr * 3 + 2] = prevZ;
        routeIdxArr[ptr] = r;
        arcTArr[ptr] = (s - 1) / SEGMENTS_PER_ROUTE;
        ptr++;

        positions[ptr * 3 + 0] = x;
        positions[ptr * 3 + 1] = y;
        positions[ptr * 3 + 2] = z;
        routeIdxArr[ptr] = r;
        arcTArr[ptr] = t;
        ptr++;
      }
      prevX = x;
      prevY = y;
      prevZ = z;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aRouteIndex', new THREE.BufferAttribute(routeIdxArr, 1));
  geometry.setAttribute('aArcT', new THREE.BufferAttribute(arcTArr, 1));

  const overviewCount = routesData.overviewCount || 12;
  const uniforms = {
    uVisibleCount: { value: overviewCount },
    uOpacity: { value: 0.0 },
    uZoomProgress: { value: 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    blending: THREE.NormalBlending,
    depthWrite: false,
    depthTest: true,
  });

  const lines = new THREE.LineSegments(geometry, material);
  lines.renderOrder = 4;
  lines.name = 'flight-routes';

  let currentMaxRoutes = Math.min(maxRoutes, list.length);

  return {
    lines,
    asOf: routesData.asOf || '2026-11-27',
    totalLoaded: list.length,
    setMaxRoutes(n) {
      currentMaxRoutes = Math.min(n, list.length);
    },
    // V1.8 航线开关：layerOpacity 0..1 由主循环平滑驱动（✌️ 晃动切换），
    // 完全隐藏时 lines.visible=false 省一个 draw call。
    update({ zoomProgress, introOpacity = 1.0, layerOpacity = 1.0 }) {
      lines.visible = layerOpacity > 0.01;
      if (!lines.visible) return;
      const expandT = smoothStepJs(
        CONFIG.transition.routesExpand[0],
        CONFIG.transition.routesExpand[1],
        zoomProgress
      );
      uniforms.uVisibleCount.value =
        overviewCount + (currentMaxRoutes - overviewCount) * expandT;
      uniforms.uZoomProgress.value = zoomProgress;
      uniforms.uOpacity.value = introOpacity * layerOpacity;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

function smoothStepJs(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
