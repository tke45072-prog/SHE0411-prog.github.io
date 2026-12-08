/**
 * 写实地球着色器层 (js/scene/globe.js)
 * - NASA Blue Marble 昼面 + NASA Black Marble 2016 夜面（真实卫星色，无冰蓝滤镜）
 * - 晨昏带 smoothstep(-0.10, 0.14, N·L)，仅在晨昏交界加一丝克制大气散射暖边
 * - 城市夜灯严格只在夜面亮起，晨昏带内平滑过渡，昼面完全不亮
 * - 从昼图蓝通道优势度提取自然海陆掩膜：海面给克制太阳镜面高光；陆地在拉近时平滑压暗让位给纬线点阵
 */
import * as THREE from '../../vendor/three.module.js';
import { CONFIG } from '../config.js';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uDayMap;
  uniform sampler2D uNightMap;
  uniform vec3 uSunDir;
  uniform float uZoomProgress;
  uniform float uIntroOpacity;
  uniform float uDayNightMix; // V1.9: 0=无昼夜均匀光照(默认) 1=真实昼夜

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    // loader.js 固定 flipY = false，纹理顶端 y=0 为北极 (+90°)，SphereGeometry 北极为 vUv.y=1
    vec2 sampleUv = vec2(vUv.x, 1.0 - vUv.y);

    vec3 dayTex = texture2D(uDayMap, sampleUv).rgb;
    vec3 nightTex = texture2D(uNightMap, sampleUv).rgb;

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);

    float ndotl = dot(N, L);

    // 昼夜过渡：严格满足 smoothstep(-0.10, 0.14, N·L)；V1.9 无昼夜模式整球按昼面
    float dayFactor = mix(1.0, smoothstep(-0.10, 0.14, ndotl), uDayNightMix);
    // 夜灯遮罩：严格递减写法 1.0 - smoothstep(low, high, x)，昼面为 0；无昼夜时夜灯全灭
    float nightMask = (1.0 - smoothstep(-0.09, 0.08, ndotl)) * uDayNightMix;

    // 从 Blue Marble RGB 自然判别海洋 vs 陆地（海洋蓝色通道明显高于红绿且整体偏深蓝）
    float blueExcess = dayTex.b - max(dayTex.r, dayTex.g * 0.94);
    float oceanMask = smoothstep(0.018, 0.085, blueExcess);
    float landMask = 1.0 - oceanMask;

    // 拉近时陆地贴图连续压暗，把视觉焦点平滑交给纬线点阵；海洋保持深邃写实底色
    float landDimT = smoothstep(${CONFIG.transition.landTextureDim[0].toFixed(2)}, ${CONFIG.transition.landTextureDim[1].toFixed(2)}, uZoomProgress);
    float landScale = mix(1.0, ${CONFIG.transition.landMinBrightness.toFixed(2)}, landDimT);
    vec3 modulatedDay = dayTex * mix(1.0, landScale, landMask);

    // 漫反射柔和漫射曲线（避免正午过曝、边缘自然压暗）
    float diffuseReal = mix(0.03, 1.0, pow(dayFactor, 0.88)) * (0.38 + 0.62 * max(ndotl, 0.0));
    // 无昼夜：均匀光照，整颗卫星色全亮（略低于正午峰值防过曝）
    float diffuse = mix(0.92, diffuseReal, uDayNightMix);
    vec3 dayLit = modulatedDay * diffuse * 1.12;

    // 海面微弱写实太阳反光（克制，不刺眼）
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 46.0) * smoothstep(0.0, 0.25, ndotl) * uDayNightMix;
    vec3 oceanGlint = vec3(1.0, 0.96, 0.90) * spec * oceanMask * 0.18;

    // 晨昏带仅加一丝极克制的大气瑞利/米氏暖边（绝不做整条浓橙带）
    float twilightBell = smoothstep(-0.11, -0.01, ndotl) * (1.0 - smoothstep(0.01, 0.15, ndotl));
    float rimView = 1.0 - max(dot(N, V), 0.0);
    vec3 twilightTint = vec3(0.88, 0.46, 0.24) * twilightBell * (0.045 + 0.055 * rimView) * uDayNightMix;

    // 夜面底色（极微弱星空地球反照轮廓，避免死黑剪影）+ 真实卫星金色城市灯火
    float nightBaseScale = mix(1.0, 0.55, landDimT * landMask);
    vec3 nightBase = dayTex * 0.016 * nightBaseScale;

    // 提纯 Black Marble 城市灯光：压掉夜图暗部底噪，突出温暖琥珀金城市群
    float lum = dot(nightTex, vec3(0.299, 0.587, 0.114));
    float cityGlow = smoothstep(0.05, 0.72, lum);
    vec3 warmLights = mix(nightTex, vec3(1.0, 0.77, 0.44) * lum * 1.35, 0.58) * (0.35 + 1.15 * cityGlow);
    // 拉近时底图夜灯略收一点，与独立金色城市点及偏暖陆地点阵层次分明
    float nightTexZoomKeep = mix(1.0, 0.62, landDimT);
    vec3 nightColor = (nightBase + warmLights * nightMask * nightTexZoomKeep) * uDayNightMix;

    vec3 finalRgb = dayLit + oceanGlint + twilightTint + nightColor;
    gl_FragColor = vec4(finalRgb, uIntroOpacity);
  }
`;

export function createGlobe({ dayTex, nightTex, segments = [160, 120] }) {
  const geometry = new THREE.SphereGeometry(
    CONFIG.camera.earthRadius,
    segments[0],
    segments[1]
  );

  const uniforms = {
    uDayMap: { value: dayTex },
    uNightMap: { value: nightTex },
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uZoomProgress: { value: 0.0 },
    uIntroOpacity: { value: 0.0 },
    uDayNightMix: { value: 0.0 }, // V1.9 默认无昼夜
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms,
    transparent: true, // 入场淡入完成后自动切为 false 以获得最优深度性能
    depthWrite: true,
    depthTest: true,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 0;
  mesh.name = 'earth-globe';

  return {
    mesh,
    uniforms,
    update({ sunDir, zoomProgress, introOpacity = 1.0, dayNightMix = 0.0 }) {
      uniforms.uDayNightMix.value = dayNightMix;
      uniforms.uSunDir.value.copy(sunDir);
      uniforms.uZoomProgress.value = zoomProgress;
      uniforms.uIntroOpacity.value = introOpacity;
      const needTrans = introOpacity < 0.999;
      if (material.transparent !== needTrans) {
        material.transparent = needTrans;
        material.needsUpdate = true;
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
