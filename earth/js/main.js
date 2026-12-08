/**
 * 「此时此刻」3D 手势地球主入口 (js/main.js)
 * 负责：CSP 监听、WebGL2 检测与静态降级、双模资源加载、真实天文实时刷新、
 * 首屏单次入场编排、手势懒加载切换、帧率监控自动升降档与渲染主循环。
 */
import * as THREE from '../vendor/three.module.js';
import { CONFIG, applyUrlFlagsToConfig, detectIsMobileDevice } from './config.js';
import { AssetLoader } from './loader.js';
import { computeAstronomyState } from './astro.js';
import { createGlobe } from './scene/globe.js';
import { createAtmosphere } from './scene/atmosphere.js';
import { createLandDots } from './scene/dots.js';
import { createFlightRoutes } from './scene/routes.js';
import { createStarfield } from './scene/stars.js';
import { createSunAndMoon } from './scene/sun-moon.js';
import { createCities } from './scene/cities.js';
import { GlobeViewController } from './input/controller.js';
import { attachPointerAndKeyboardInput } from './input/touch.js';
import { GestureProcessor } from './input/gesture.js';
import { HandTrackerManager } from './hand/landmarker.js';
import { HudView } from './ui/hud.js';
import { NearPromptBannerView } from './ui/cursor.js';
import { HandSkeletonView } from './ui/skeleton.js';
import { OnboardingCard } from './ui/onboarding.js';
import { DebugPanel } from './ui/debug.js';

// 1. 最早挂载 CSP 违规事件监听（供 ?debug=1 面板核验零外部请求与策略合规）
const cspViolations = [];
window.addEventListener('securitypolicyviolation', (e) => {
  cspViolations.push({
    directive: e.violatedDirective || e.effectiveDirective || 'unknown',
    blockedURI: e.blockedURI || '',
    time: new Date().toISOString(),
  });
});

const params = new URLSearchParams(window.location.search);
applyUrlFlagsToConfig(params);
const useRaw = params.get('raw') === '1';
const debugEnabled = params.get('debug') === '1';
const handParam = params.get('hand'); // 'main' | 'worker' | 'auto' | null
const handMode = handParam === 'worker' || handParam === 'auto' ? handParam : 'main';
const preferWorker = handMode === 'worker';
const fixedUtcStr = params.get('utc'); // 可选固定时刻核验参数，默认取实时 UTC

function easeOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3);
}

function easeOutQuart(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 4);
}

function showToast(msg, durationMs = 4500) {
  const el = document.getElementById('status-toast');
  if (!el || !msg) return;
  el.textContent = msg;
  el.classList.add('is-visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.classList.remove('is-visible');
  }, durationMs);
}

async function renderWebGL2Fallback(loader) {
  const fallbackEl = document.getElementById('webgl-fallback');
  const imgEl = document.getElementById('webgl-fallback-img');
  const loadingEl = document.getElementById('boot-loader');
  if (loadingEl) loadingEl.hidden = true;
  if (!fallbackEl) return;
  fallbackEl.hidden = false;

  try {
    const { uint8, meta } = await loader.loadBytes('earth_day_2k');
    const url = URL.createObjectURL(new Blob([uint8], { type: meta.mime || 'image/webp' }));
    if (imgEl) imgEl.src = url;
  } catch {
    if (imgEl) imgEl.src = './tex/earth_day_2k.webp';
  }
}

async function boot() {
  const isMobile = detectIsMobileDevice();
  const tierChain = isMobile
    ? [CONFIG.tiers.mobileHigh, CONFIG.tiers.mobileMid, CONFIG.tiers.mobileLow]
    : [CONFIG.tiers.desktopHigh, CONFIG.tiers.desktopMid];
  let tierIdx = 0;
  let currentTier = tierChain[tierIdx];

  const loader = new AssetLoader({ useRaw, baseUrl: './' });
  const debugPanel = new DebugPanel({ enabled: debugEnabled, cspViolations, loader });

  const canvas = document.getElementById('earth-canvas');
  const gl2 = canvas?.getContext('webgl2', {
    alpha: false,
    antialias: currentTier.msaa,
    powerPreference: 'high-performance',
    stencil: false,
    depth: true,
  });

  if (!gl2) {
    await renderWebGL2Fallback(loader);
    return;
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl2,
    alpha: false,
    antialias: currentTier.msaa,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 1);
  renderer.info.autoReset = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    CONFIG.camera.fovDeg,
    window.innerWidth / Math.max(1, window.innerHeight),
    CONFIG.camera.near,
    CONFIG.camera.far
  );

  const controller = new GlobeViewController(camera);
  const gesture = new GestureProcessor(controller);

  let effectivePixelRatio = 1.0;

  function computeClampedDpr(tier, vw, vh) {
    const rawDpr = window.devicePixelRatio || 1;
    let dpr = Math.min(rawDpr, tier.maxDpr);
    const maxPx = tier.maxCanvasMp * 1_000_000;
    const curPx = vw * vh * dpr * dpr;
    if (curPx > maxPx) {
      dpr = Math.max(0.85, Math.sqrt(maxPx / Math.max(1, vw * vh)));
    }
    return dpr;
  }

  function updateViewportSize() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    effectivePixelRatio = computeClampedDpr(currentTier, vw, vh);
    renderer.setPixelRatio(effectivePixelRatio);
    renderer.setSize(vw, vh, false);
    camera.aspect = vw / Math.max(1, vh);
    camera.updateProjectionMatrix();
    controller.recomputeOverviewDistance(vw, vh, detectIsMobileDevice());
  }
  updateViewportSize();
  window.addEventListener('resize', updateViewportSize);

  // 2. 并行加载首屏贴图与数据（绝不在此处加载任何 MediaPipe wasm / 模型资源！）
  const dayAssetId = currentTier.texRes === '4k' ? 'earth_day_4k' : 'earth_day_2k';
  const nightAssetId = currentTier.texRes === '4k' ? 'earth_night_4k' : 'earth_night_2k';
  const dotsAssetId = currentTier.dotsAsset;
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 4);

  let bootResources;
  try {
    await loader.ensureManifest();
    const [dayTex, nightTex, moonTex, starsRes, dotsRes, citiesJson, routesJson] =
      await Promise.all([
        loader.loadTexture(dayAssetId, { srgb: false, anisotropy: maxAniso }),
        loader.loadTexture(nightAssetId, { srgb: false, anisotropy: maxAniso }),
        loader.loadTexture('moon_1k', { srgb: false, anisotropy: 2 }),
        loader.loadBytes('stars'),
        loader.loadBytes(dotsAssetId),
        loader.loadJson('cities_json', 'data/cities.json'),
        loader.loadJson('routes_json', 'data/routes.json'),
      ]);
    bootResources = { dayTex, nightTex, moonTex, starsRes, dotsRes, citiesJson, routesJson };
  } catch (err) {
    console.error('[Boot] 首屏资源加载失败:', err);
    const bootText = document.getElementById('boot-loader-text');
    if (bootText) bootText.textContent = `资源加载异常：${err.message || err}`;
    return;
  }

  // 3. 构建全部 9 个 WebGL2 场景渲染层（总 draw calls = 9 <= 12）
  const starsLayer = createStarfield(bootResources.starsRes.uint8);
  const sunMoonLayer = createSunAndMoon({ moonTex: bootResources.moonTex });
  const globeLayer = createGlobe({
    dayTex: bootResources.dayTex,
    nightTex: bootResources.nightTex,
    segments: currentTier.sphereSegs,
  });
  const atmoLayer = createAtmosphere({ segments: currentTier.sphereSegs });
  const dotsLayer = createLandDots(bootResources.dotsRes.uint8, { isMobile });
  const routesLayer = createFlightRoutes(bootResources.routesJson, {
    maxRoutes: currentTier.maxRoutes,
  });
  const citiesLayer = createCities(
    bootResources.citiesJson,
    document.getElementById('city-labels-layer'),
    { maxLabels: currentTier.maxCityLabels }
  );

  scene.add(starsLayer.points);
  scene.add(sunMoonLayer.group);
  scene.add(atmoLayer.group);
  scene.add(globeLayer.mesh);
  scene.add(dotsLayer.points);
  scene.add(routesLayer.lines);
  scene.add(citiesLayer.points);

  // 更新页脚真实航线数据日期
  const routeDateEl = document.getElementById('route-date-label');
  if (routeDateEl) {
    routeDateEl.textContent = `航线样本 · 数据日期 ${routesLayer.asOf}`;
  }

  // 4. 初始化 UI 与输入绑定
  const hud = new HudView(document.getElementById('hud-panel'));
  const bannerView = new NearPromptBannerView(
    document.getElementById('near-prompt-banner')
  );
  const skeletonView = new HandSkeletonView(document.getElementById('hand-skeleton'));
  const onboarding = new OnboardingCard(document.getElementById('onboarding-card'));
  const bottomBar = document.getElementById('bottom-bar');
  const btnHand = document.getElementById('btn-hand');
  const btnReset = document.getElementById('btn-reset');

  attachPointerAndKeyboardInput(canvas, controller);

  btnReset?.addEventListener('click', () => {
    controller.resetToDefault();
  });

  // 5. 手势追踪管理器（懒创建，未点击绝不请求网络）
  let handTracker = null;
  let lastThreadMode = handMode === 'worker' ? 'worker' : 'main';
  let handStatusSnapshot = {
    running: false,
    initializing: false,
    threadMode: lastThreadMode,
    requestedMode: handMode,
    delegate: '-',
    cameraStatus: 'unrequested',
    cameraResolution: '-',
    inputSize: '-',
    ladderStep: '480@30',
    errorReason: '',
    measuredHz: 0,
    inferMs: 0,
    inferP50Ms: 0,
    inferP95Ms: 0,
    e2eP95Ms: 0,
    targetHz: 30,
  };

  function syncHandButtonUi() {
    if (!btnHand) return;
    if (handStatusSnapshot.initializing) {
      btnHand.disabled = true;
      btnHand.textContent = '正在准备手势…';
      btnHand.classList.remove('is-active');
    } else if (handStatusSnapshot.running) {
      btnHand.disabled = false;
      btnHand.textContent = '停用手势';
      btnHand.classList.add('is-active');
    } else {
      btnHand.disabled = false;
      btnHand.textContent = '用手控制';
      btnHand.classList.remove('is-active');
    }
  }

  btnHand?.addEventListener('click', async () => {
    if (handTracker?.running) {
      handTracker.stop();
      gesture.setEnabled(false);
      onboarding.dismiss();
      syncHandButtonUi();
      return;
    }

    if (!handTracker) {
      handTracker = new HandTrackerManager({
        loader,
        handMode,
        preferWorker,
        isMobile,
        isGrabbedGetter: () => gesture.state === 'GRABBED' || gesture.state === 'FROZEN_HOLD',
        renderFrameMsGetter: () => smoothFrameMs,
        onLandmarks: (packet, tsMs) => {
          const lm = Array.isArray(packet) ? packet : packet?.landmarks;
          if (lm && lm.length >= 21) {
            onboarding.notifyHandDetected();
          }
          try {
            gesture.onDetectionResult(packet, tsMs);
          } catch (err) {
            // 防御：单帧手势处理异常绝不能静默冻住整条链路，下一帧继续；
            // V1.7 计数并留痕，?debug=1 面板可见，不再静默吞掉真机异常。
            if (gesture.debug) {
              gesture.debug.frameErrors++;
              gesture.debug.lastFrameError = String(err?.message || err).slice(0, 120);
            }
            console.warn('[Gesture] 单帧处理异常（已跳过该帧）:', err);
          }
        },
        onStatusChange: (st) => {
          if (st.threadMode && st.threadMode !== lastThreadMode) {
            lastThreadMode = st.threadMode;
            // auto 模式后台切换线程时清空状态重新锚定
            if (gesture.enabled) {
              gesture.resetAll();
            }
          }
          handStatusSnapshot = st;
          if (st.targetHz) {
            controller.setGestureRateHz(st.targetHz);
          }
          if (!st.running && !st.initializing) {
            gesture.setEnabled(false);
          }
          if (st.errorReason && !st.running && !st.initializing) {
            showToast(st.errorReason);
          }
          syncHandButtonUi();
        },
      });
    }

    syncHandButtonUi();
    const ok = await handTracker.start();
    if (ok) {
      gesture.setEnabled(true);
      onboarding.maybeShow();
    } else {
      gesture.setEnabled(false);
    }
    syncHandButtonUi();
  });

  // 隐藏首屏淡出遮罩并启动单次入场动画
  const bootLoaderEl = document.getElementById('boot-loader');
  if (bootLoaderEl) {
    bootLoaderEl.classList.add('is-hidden');
    setTimeout(() => {
      bootLoaderEl.hidden = true;
    }, 450);
  }

  const introStartMs = performance.now();
  let hudRevealed = false;

  // 天文状态每秒刷新一次（太阳地球自转每分钟仅移动 0.25°，1s 刷新足够丝滑且省 CPU）
  const sunDirVec = new THREE.Vector3();
  const moonDirVec = new THREE.Vector3();
  let astroState = null;
  let lastAstroUpdateMs = -10000;

  function refreshAstronomy(nowMs) {
    if (nowMs - lastAstroUpdateMs < 1000 && astroState) return;
    lastAstroUpdateMs = nowMs;
    const targetDate = fixedUtcStr ? new Date(fixedUtcStr) : new Date();
    const validDate = Number.isNaN(targetDate.getTime()) ? new Date() : targetDate;
    astroState = computeAstronomyState(validDate);
    sunDirVec.set(astroState.sunDir.x, astroState.sunDir.y, astroState.sunDir.z).normalize();
    moonDirVec.set(astroState.moonDir.x, astroState.moonDir.y, astroState.moonDir.z).normalize();
  }
  refreshAstronomy(introStartMs);

  // V1.8 航线开关（✌️ 晃动切换）：平滑淡入淡出，切换时轻提示浮字
  let routesFade = 1.0;
  let lastRoutesToggleCount = gesture.routesToggleCount;
  // V1.9 昼夜开关（捏合切换）：默认无昼夜 dayNightMix=0，约 0.6s 平滑过渡到真实昼夜
  let dayNightMix = 0.0;
  let lastDayNightToggleCount = gesture.dayNightToggleCount;

  // 性能治理器状态
  let lastFrameMs = introStartMs;
  let smoothFrameMs = 16.67;
  let fpsCounter = 0;
  let fpsDisplay = 60;
  let fpsWindowStart = introStartMs;
  let overBudgetSec = 0;
  let healthySec = 0;
  let lastTierSwitchMs = introStartMs;
  let lastDrawCalls = 0;

  function applyTierSettings(tier) {
    currentTier = tier;
    updateViewportSize();
    routesLayer.setMaxRoutes(tier.maxRoutes);
    citiesLayer.setMaxLabels(tier.maxCityLabels);
  }

  function stepPerfGovernor(nowMs, dtSec, frameMs) {
    smoothFrameMs = smoothFrameMs * 0.9 + frameMs * 0.1;
    const sinceSwitchSec = (nowMs - lastTierSwitchMs) * 0.001;
    if (sinceSwitchSec < CONFIG.perfGovernor.cooldownSec) return;

    if (smoothFrameMs > CONFIG.perfGovernor.frameBudgetMs) {
      overBudgetSec += dtSec;
      healthySec = 0;
      if (overBudgetSec >= CONFIG.perfGovernor.downgradeHoldSec && tierIdx < tierChain.length - 1) {
        tierIdx++;
        applyTierSettings(tierChain[tierIdx]);
        lastTierSwitchMs = nowMs;
        overBudgetSec = 0;
      }
    } else if (smoothFrameMs < CONFIG.perfGovernor.healthyFrameMs) {
      healthySec += dtSec;
      overBudgetSec = Math.max(0, overBudgetSec - dtSec * 0.5);
      if (healthySec >= CONFIG.perfGovernor.upgradeHoldSec && tierIdx > 0) {
        tierIdx--;
        applyTierSettings(tierChain[tierIdx]);
        lastTierSwitchMs = nowMs;
        healthySec = 0;
      }
    } else {
      overBudgetSec = Math.max(0, overBudgetSec - dtSec * 0.3);
      healthySec = Math.max(0, healthySec - dtSec * 0.3);
    }
  }

  // 6. 渲染主循环
  function animate(nowMs) {
    requestAnimationFrame(animate);

    const rawDtMs = Math.max(0.5, nowMs - lastFrameMs);
    lastFrameMs = nowMs;
    const dtSec = Math.min(0.06, rawDtMs * 0.001);

    fpsCounter++;
    if (nowMs - fpsWindowStart >= 500) {
      fpsDisplay = Math.round((fpsCounter * 1000) / (nowMs - fpsWindowStart));
      fpsCounter = 0;
      fpsWindowStart = nowMs;
    }

    // 首屏单次入场进度计算
    const introElapsed = nowMs - introStartMs;
    const starOpacity = controller.reducedMotion
      ? 1.0
      : easeOutCubic(introElapsed / CONFIG.animation.introStarFadeMs);
    const earthIntroT = controller.reducedMotion
      ? 1.0
      : easeOutQuart(introElapsed / CONFIG.animation.introEarthMs);
    controller.introScale =
      CONFIG.animation.introEarthStartScale +
      (1.0 - CONFIG.animation.introEarthStartScale) * earthIntroT;
    const earthOpacity = Math.min(1.0, earthIntroT * 1.15);

    if (!hudRevealed && introElapsed >= CONFIG.animation.introHudDelayMs) {
      hudRevealed = true;
      hud.showIntro();
      bottomBar?.classList.add('is-visible');
    }

    // 刷新天文、手势超时、统一弹簧控制器
    refreshAstronomy(nowMs);
    gesture.tickTimeoutCheck(nowMs);
    // V1.9 捏合切换昼夜：检测切换计数 -> 浮字；mix 约 0.6s 线性趋近目标，传入时做 smoothstep 缓动
    if (gesture.dayNightToggleCount !== lastDayNightToggleCount) {
      lastDayNightToggleCount = gesture.dayNightToggleCount;
      showToast(gesture.dayNightOn ? '昼夜已开启' : '昼夜已关闭', 1800);
    }
    const dayNightTarget = gesture.dayNightOn ? 1.0 : 0.0;
    const dnStep = Math.min(0.25, rawDtMs * 0.001) / 0.6; // 按真实时间约 0.6s，低帧率不拖长
    dayNightMix += Math.max(-dnStep, Math.min(dnStep, dayNightTarget - dayNightMix));
    const dayNightEased = dayNightMix * dayNightMix * (3 - 2 * dayNightMix);
    const viewState = controller.update(nowMs, dtSec);

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // 更新全部场景层
    starsLayer.update({
      gastRad: astroState.gastRad,
      timeSec: nowMs * 0.001,
      pixelRatio: effectivePixelRatio,
      opacity: starOpacity,
    });

    sunMoonLayer.update({
      sunDir: sunDirVec,
      moonDir: moonDirVec,
      camera,
      dtSec,
      introOpacity: earthOpacity,
    });

    globeLayer.update({
      sunDir: sunDirVec,
      zoomProgress: viewState.zoomProgress,
      introOpacity: earthOpacity,
      dayNightMix: dayNightEased,
    });

    atmoLayer.update({
      sunDir: sunDirVec,
      zoomProgress: viewState.zoomProgress,
      introOpacity: earthOpacity,
      dayNightMix: dayNightEased,
    });

    dotsLayer.update({
      sunDir: sunDirVec,
      zoomProgress: viewState.zoomProgress,
      pixelRatio: effectivePixelRatio,
      viewportHeight: vh,
      activeRatio: currentTier.dotsRatio,
      introOpacity: earthOpacity,
      dayNightMix: dayNightEased,
    });

    // ✌️ 晃动切换航线：检测切换计数变化 -> 浮字提示；淡入淡出平滑过渡
    if (gesture.routesToggleCount !== lastRoutesToggleCount) {
      lastRoutesToggleCount = gesture.routesToggleCount;
      showToast(gesture.routesVisible ? '航线已显示' : '航线已隐藏', 1800);
    }
    const routesTarget = gesture.routesVisible ? 1.0 : 0.0;
    routesFade += (routesTarget - routesFade) * Math.min(1, dtSec * 7);
    if (Math.abs(routesTarget - routesFade) < 0.01) routesFade = routesTarget;

    routesLayer.update({
      zoomProgress: viewState.zoomProgress,
      introOpacity: earthOpacity,
      layerOpacity: routesFade,
    });

    citiesLayer.update({
      camera,
      sunDir: sunDirVec,
      zoomFactor: viewState.zoomFactor,
      zoomProgress: viewState.zoomProgress,
      pixelRatio: effectivePixelRatio,
      viewportWidth: vw,
      viewportHeight: vh,
      dtSec,
      introOpacity: earthOpacity,
      labelOpacity: routesFade,
      dayNightMix: dayNightEased,
    });

    renderer.render(scene, camera);
    lastDrawCalls = renderer.info.render.calls;

    // 更新轻量 UI（HUD 内部节流 250ms，光标/骨架仅在手势开启时更新）
    hud.update(nowMs, {
      viewState,
      astroState,
      controlLabel: gesture.getStatusLabelZh(),
    });
    try { bannerView.update(gesture); } catch (err) { console.warn('[UI] 横幅更新异常:', err); }
    try { skeletonView.update(gesture, nowMs); } catch (err) { console.warn('[UI] 骨架更新异常:', err); }

    if (introElapsed > 2200) {
      stepPerfGovernor(nowMs, dtSec, Math.min(80, rawDtMs));
    }

    if (debugEnabled) {
      debugPanel.update(nowMs, {
        fps: fpsDisplay,
        frameMs: smoothFrameMs,
        tierName: currentTier.name,
        pixelRatio: effectivePixelRatio,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        drawCalls: lastDrawCalls,
        gesture,
        handStatus: handStatusSnapshot,
      });
    }
  }

  // 暴露只读诊断句柄供本地自动化回归与控制台核验
  window.__EARTH_APP__ = {
    controller,
    gesture,
    skeletonView,
    loader,
    getStats: () => ({
      fps: fpsDisplay,
      frameMs: +smoothFrameMs.toFixed(2),
      drawCalls: lastDrawCalls,
      tier: currentTier.name,
      dpr: effectivePixelRatio,
      view: {
        lat: +controller.latDeg.toFixed(2),
        lon: +wrapLonSafe(controller.lonUnwrapped).toFixed(2),
        zoom: +controller.zoom.toFixed(3),
      },
      astro: astroState,
      routesVisible: gesture.routesVisible,
      routesFade: +routesFade.toFixed(3),
      dayNightOn: gesture.dayNightOn,
      dayNightMix: +dayNightMix.toFixed(3),
      cspViolations: [...cspViolations],
      loader: loader.getSnapshot(),
      hand: handStatusSnapshot,
    }),
  };

  requestAnimationFrame(animate);
}

function wrapLonSafe(l) {
  return (((l + 180) % 360) + 360) % 360 - 180;
}

boot();
