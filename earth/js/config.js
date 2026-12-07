/**
 * 「此时此刻」集中可调参数配置 (js/config.js)
 * 所有镜头、过渡、弹簧、One Euro 滤波、手势判定、防串轴与性能档位参数统一在此管理，方便真机微调。
 */
export const CONFIG = {
  appTitle: '此时此刻',

  // 场景与镜头
  camera: {
    earthRadius: 1.0,
    fovDeg: 35,
    overviewScreenHeightRatio: 0.45, // 总览时地球直径占可用视口高度约 45% (844px 屏高下约 320~350px)
    mobileCenterYOffsetRatio: -0.02, // 手机端地球视觉中心在可用高度约 48%（略偏上避开底部按钮区）
    maxZoom: 3.0,                    // 最大拉近倍数（不糊点阵）
    minZoom: 0.92,                   // 允许轻微拉远余量，松手回弹或停在 >= 0.95
    defaultLonDeg: 110.0,            // 首屏东经 110°
    defaultLatDeg: 28.0,             // 首屏北纬 28°（东亚居中）
    maxLatDeg: 75.0,                 // 纬度锁 ±75°
    near: 0.1,
    far: 140.0,
  },

  // 首屏入场与程序化复位动画
  animation: {
    introStarFadeMs: 600,
    introEarthMs: 1600,
    introEarthStartScale: 0.92,
    introHudDelayMs: 400,
    introHudDurationMs: 700,
    resetBaseMs: 900,
    resetMaxMs: 1400,
    resetPullbackThresholdDeg: 90,
    resetPullbackRatio: 0.10,        // 转角 > 90° 中途先拉远 10%
    idleDelayMs: 4000,               // 静止 4s 后开始极慢自转
    idleRotateDegPerSec: 2.4,        // 2.4°/s 自转
    sunOccludeFadeSec: 0.25,         // 太阳被地球遮挡 0.25s 淡出
  },

  // 连续拉近视觉过渡区间（按归一化 zoomProgress: 0 = 1x 总览, 1 = 3x 最近）
  transition: {
    outerHaloFade: [0.04, 0.52],     // 外光环淡出
    dotsFadeIn: [0.05, 0.50],        // 陆地点阵淡入
    landTextureDim: [0.08, 0.62],    // 昼面陆地贴图同步压暗让位给点阵
    landMinBrightness: 0.30,
    dotSizePx: [1.4, 2.6],           // 点径 1.4 -> 2.6 px
    routesExpand: [0.08, 0.72],      // 航线从 12 条连续增至上限
    cityLabelsZoomStart: 1.36,       // 缩放超过 ~1.36x 开始浮现中文城市名
    cityLabelsZoomFull: 1.78,
  },

  // 弹簧与惯性参数（触控、鼠标、键盘、手势共用）
  spring: {
    rotHalfLifeMs: 60,               // 旋转临界阻尼弹簧半衰期 ~60ms
    zoomHalfLifeMs: 90,              // 缩放临界阻尼弹簧半衰期 ~90ms
    inertiaDecayPerSec: 4.2,         // 松手旋转惯性阻尼衰减率
    maxInertiaDegPerSec: 135,        // 松手最大角速度上限（防甩飞）
    minStopVelDegPerSec: 0.08,
  },

  // 触控 / 鼠标 / 键盘灵敏度
  pointer: {
    dragDegPerScreenWidth: 165,      // 横拖整屏对应的基准经度转角（随缩放自动变细）
    wheelZoomSpeed: 0.0014,
    keyRotateDeg: 8.0,
    keyZoomStep: 0.16,
  },

  // One Euro 滤波器参数（按检测时间戳运行）
  filters: {
    palmMinCutoff: 1.0,              // Hz
    palmBeta: 0.012,
    palmDCutoff: 1.0,
    scaleMinCutoff: 0.6,             // Hz
    scaleBeta: 0.008,
    scaleDCutoff: 1.0,
  },

  // 隔空手势核心参数（第 5 节）
  gesture: {
    enterOpenCount: 3,               // 张开手掌（>=3 非拇指伸直）连续 3 帧进入抓住
    exitFistCount: 3,                // 握拳（<=1 伸直）连续 3 帧松手
    exitGeneralCount: 4,             // 非明确握拳但持续不满足张掌 4 帧退出（滞回）
    lostHandTimeoutMs: 220,          // 150-300ms 离开画面自动松手 + 惯性滑停
    activeZoneRatio: 0.70,           // 只取画面中间 70% 区域映射
    yawSpanDegAt1x: 155,             // 中间 70% 画幅对应的经度满幅转动角（随 zoom 变细）
    pitchSpanDegAt1x: 95,            // 中间 70% 画幅对应的纬度满幅转动角
    palmDeadzoneNorm: 0.0055,        // 掌心软死区 ~0.55% 画幅（停手零飘移）
    scaleLogDeadzone: 0.045,         // 缩放对数比软死区 0.045
    scaleZoomGain: 2.60,             // 掌尺度增大约 40% (ln(1.4)=0.336, 减死区 0.291 * 2.6 ≈ log(2.13)~2.4x)
    rampInMs: 250,                   // 张掌确认后前 250ms 增益从 0 线性升到 1
    outlierPalmJump: 0.20,           // 单帧掌心跳变 > 20% 画幅视为跳点重锚/丢弃
    outlierScaleJump: 0.25,          // 单帧掌尺度跳变 > 25% 视为跳点
    minPalmScale: 0.058,             // 太远阈值 -> 提示「靠近一点」
    maxPalmScale: 0.36,              // 太近贴脸阈值 -> 提示「远一点」
    // 转与推防串轴互相降权
    crossAxis: {
      scaleVelSuppressThresh: 0.55,  // ln(scale)/s 明显推拉速率
      palmVelQuietThresh: 0.16,      // 掌心基本不动速率
      palmVelSuppressThresh: 0.38,   // 明显横移速率
      scaleVelQuietThresh: 0.22,     // 掌尺度稳定速率
      minGain: 0.25,                 // 被抑制轴临时降权到 25%
      recoverTauMs: 80,              // ~80ms 连续恢复，不硬切
    },
  },

  // MediaPipe Hand Landmarker 识别参数
  hand: {
    minHandDetectionConfidence: 0.60,
    minHandPresenceConfidence: 0.60,
    minTrackingConfidence: 0.55,
    desktopVideo: { width: 640, height: 480, fps: 30, maxLongSide: 480, targetHz: 30 },
    mobileVideo: { width: 480, height: 360, fps: 30, maxLongSide: 384, targetHz: 20 },
    fallbackHzSteps: [20, 15, 10],
  },

  // 性能预算与自动升降档（第 7 节）
  tiers: {
    desktopHigh: {
      name: 'desktop-high',
      isMobile: false,
      maxDpr: 2.0,
      maxCanvasMp: 3.8,
      msaa: true,
      sphereSegs: [160, 120],
      texRes: '4k',
      dotsAsset: 'dots_desktop',
      dotsRatio: 1.0,
      maxRoutes: 120,
      maxCityLabels: 14,
    },
    desktopMid: {
      name: 'desktop-mid',
      isMobile: false,
      maxDpr: 1.5,
      maxCanvasMp: 2.2,
      msaa: false,
      sphereSegs: [128, 96],
      texRes: '4k',
      dotsAsset: 'dots_desktop',
      dotsRatio: 0.7,
      maxRoutes: 90,
      maxCityLabels: 12,
    },
    mobileHigh: {
      name: 'mobile-high',
      isMobile: true,
      maxDpr: 1.5,
      maxCanvasMp: 0.8,
      msaa: false,
      sphereSegs: [96, 72],
      texRes: '2k',
      dotsAsset: 'dots_mobile',
      dotsRatio: 1.0,
      maxRoutes: 60,
      maxCityLabels: 8,
    },
    mobileMid: {
      name: 'mobile-mid',
      isMobile: true,
      maxDpr: 1.25,
      maxCanvasMp: 0.65,
      msaa: false,
      sphereSegs: [96, 72],
      texRes: '2k',
      dotsAsset: 'dots_mobile',
      dotsRatio: 0.85,
      maxRoutes: 48,
      maxCityLabels: 7,
    },
    mobileLow: {
      name: 'mobile-low',
      isMobile: true,
      maxDpr: 1.0,
      maxCanvasMp: 0.5,
      msaa: false,
      sphereSegs: [80, 60],
      texRes: '2k',
      dotsAsset: 'dots_mobile',
      dotsRatio: 0.6,
      maxRoutes: 36,
      maxCityLabels: 6,
    },
  },

  perfGovernor: {
    frameBudgetMs: 21.5,             // 持续低于 ~46fps 触发降档评估
    downgradeHoldSec: 2.5,           // 连续 2.5s 超标降档
    healthyFrameMs: 17.2,            // 稳定接近 60fps
    upgradeHoldSec: 10.0,            // 连续 10s 健康升档
    cooldownSec: 5.0,                // 升降档至少间隔 5s
  },

  storageKeys: {
    onboardingDone: 'ssck_onboard_v1',
  },
};

export function detectIsMobileDevice() {
  const smallScreen = Math.min(window.innerWidth, window.innerHeight) <= 620;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touchUA = /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || '');
  return smallScreen || (coarse && touchUA);
}
