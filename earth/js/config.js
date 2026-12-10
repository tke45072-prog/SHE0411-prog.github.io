/**
 * 「此时此刻」集中可调参数配置 (js/config.js)
 * V1.1 手势精确度与跟手度优化版（保留 ?preset=v1 一键回滚对照与实验开关）
 */
export const CONFIG = {
  appTitle: '此时此刻',
  presetName: 'v1.6',

  // 场景与镜头（保持 V1 画面参数不变）
  camera: {
    earthRadius: 1.0,
    fovDeg: 35,
    overviewScreenHeightRatio: 0.45,
    mobileCenterYOffsetRatio: -0.02,
    maxZoom: 3.0,
    minZoom: 0.92,
    gestureMinZoom: 1.0,
    defaultLonDeg: 110.0,
    defaultLatDeg: 28.0,
    maxLatDeg: 75.0,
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
    resetPullbackRatio: 0.10,
    idleDelayMs: 4000,
    idleRotateDegPerSec: 2.4,
    sunOccludeFadeSec: 0.25,
  },

  // 连续拉近视觉过渡区间
  transition: {
    outerHaloFade: [0.04, 0.52],
    dotsFadeIn: [0.05, 0.50],
    landTextureDim: [0.08, 0.62],
    landMinBrightness: 0.30,
    dotSizePx: [1.4, 2.6],
    routesExpand: [0.08, 0.72],
    cityLabelsZoomStart: 1.36,
    cityLabelsZoomFull: 1.78,
  },

  // 弹簧与惯性参数（触摸保持 60/90 不动；手势使用专属分档弹簧）
  spring: {
    rotHalfLifeMs: 60,
    zoomHalfLifeMs: 90,
    gestureByHz: {
      30: { rotHalfLifeMs: 35, zoomHalfLifeMs: 36 },
      24: { rotHalfLifeMs: 42, zoomHalfLifeMs: 44 },
      20: { rotHalfLifeMs: 50, zoomHalfLifeMs: 54 },
      15: { rotHalfLifeMs: 65, zoomHalfLifeMs: 72 },
    },
    inertiaDecayPerSec: 4.2,
    maxInertiaDegPerSec: 135,
    gestureMaxInertiaDegPerSec: 90,
    gestureInertiaDecayPerSec: 6,
    gestureLostInertiaScale: 0.55,
    minStopVelDegPerSec: 0.08,
  },

  // 触控 / 鼠标 / 键盘灵敏度
  pointer: {
    dragDegPerScreenWidth: 165,
    wheelZoomSpeed: 0.0014,
    keyRotateDeg: 8.0,
    keyZoomStep: 0.16,
  },

  // One Euro 滤波器参数（V1.1 修正 prevRaw 导数定义 + 2D 速度模长 + ln(scale) 滤波）
  filters: {
    useLegacyDerivativeBug: false,   // ?preset=v1 时回滚旧行为做同机 A/B
    palmMinCutoff: 1.45,              // Hz，平衡死区增加后的首动延迟
    palmBeta: 13.0,                  // 提高手掌移动时的截止频率，补偿较宽旋转死区
    palmDCutoff: 3.0,                // Hz (改前 1.0)
    palmMaxCutoff: 12.0,             // 上限 12Hz
    palmNoiseFloor: 0.025,           // 导数噪声地板 0.025 画幅/s
    scaleMinCutoff: 1.3,             // Hz, 作用于 ln(scale) (V1: 0.6; brief 起点 1.0 -> 调优 1.3)
    scaleBeta: 16.0,                 // 作用于 ln(scale)/s (V1: 0.008; brief 起点 7.0 -> 调优 16.0 压滞后至~150ms)
    scaleDCutoff: 3.0,               // Hz (V1: 1.0; brief 起点 2.5 -> 调优 3.0)
    scaleMaxCutoff: 12.0,            // 上限 12Hz (brief 起点 10.0 -> 调优 12.0)
    scaleNoiseFloor: 0.05,           // 噪声地板 0.05 ln/s (brief 起点 0.07 -> 调优 0.05)
    skeletonPointTauMs: 36,          // 骨架显示逐点轻平滑 EMA
  },

  // 第一批 & V1.2：五指身份识别、单指状态机与手别显示参数
  fingers: {
    metricTauMs: 48,                 // E/A/P 状态量轻平滑 EMA (40~60ms)
    extendEnter: 0.84,               // V1.2: 0.89 -> 0.84（兼容自然放松微弯张掌与前摄透视缩短）
    extendExit: 0.80,                // V1.2: 0.83 -> 0.80（保留 0.04 滞回带，同时确保半弯 ~0.78 干脆退出）
    curlEnter: 0.65,                 // 进弯曲 E <= 0.65
    curlExit: 0.74,                  // 出弯曲 E > 0.74
    mcpFoldBlockCos: 0.25,           // 指根折入掌心时禁止判为伸直
    confirmMinFrames: 2,             // >= 2 张可信帧
    confirmMs: 60,                   // 证据 >= 60ms (毫秒制)
    pinchEnter: 0.28,                // P = |4-8|/掌宽 < 0.28 进 pinch
    pinchExit: 0.42,                 // P > 0.42 出 pinch
    edgeMargin: 0.02,                // < 0.02 或 > 0.98 判贴边
    minPalmTrustedForAnchor: 4,      // V1.5 起仅作显示/估算参考，不再拦截抓取
    boneRatioMin: 0.60,              // 图像空间骨长比下限
    boneRatioMax: 1.55,              // 图像空间骨长比上限
    impossibleJointCos: 0.68,        // 关节反折不可能角阈值
    tipJumpPalmRatio: 0.35,          // 单指指尖跳变阈值（掌宽比）
    freezeHoldMs: 150,               // 单指失信冻结虚线保持 <= 150ms
    recoverFrames: 2,                // 恢复需连续 2 张可信帧
    handednessMinScore: 0.505,       // 仅用于手别显示的投票
    handednessWindow: 5,
    handednessLockCount: 3,
    handednessResetLostMs: 600,      // 整手丢失 >= 600ms 重投票
    colors: {
      thumb: '#F4C76B',              // 拇 琥珀
      index: '#56B4E9',              // 食 天蓝
      middle: '#42C7A5',             // 中 青绿
      ring: '#D991C5',               // 无 粉紫
      pinky: '#F28C58',              // 小 珊瑚橙
      palm: '#8E99A8',               // 掌 中性灰
    },
  },

  // 第二批 & 第三批 & V1.2：隔空手势核心参数
  gesture: {
    useV1LegacyMode: false,          // ?preset=v1 回滚旧数根数+硬松手逻辑
    // V1.5 抓取退回 V1 数指判断：张掌连续 2 帧即抓，不再用时间制确认卡抓取
    enterOpenFrames: 2,
    // 旧时间制确认参数（保留兼容，不再拦截抓取/松手）
    enterOpenMs: 65,
    exitFistMs: 50,
    exitHoldMs: 120,
    minConfirmFrames: 2,
    // 旧版帧数参数（仅 ?preset=v1 使用）
    enterOpenCount: 3,
    exitFistCount: 3,
    exitGeneralCount: 4,

    // 映射与死区
    activeZoneRatio: 0.70,
    yawSpanDegAt1x: 155,
    pitchSpanDegAt1x: 95,
    rotHysteresis: {
      startRadius: 0.0026,            // 画幅二维位移滞回启动半径
      relockWindowMs: 100,           // 最近 100ms 窗口
      relockDiameter: 0.0018,        // 位置直径 <= 0.0018
      relockSpeed: 0.018,            // 且速度 < 0.018 画幅/s 重新锁定
    },
    palmDeadzoneNorm: 0.0055,        // V1 兼容保留
    scaleLogHysteresis: 0.015,       // V1.1 缩放对数位置滞回 ±0.015 (改前软死区 0.045)
    scaleLogDeadzone: 0.045,         // V1 兼容保留
    scaleZoomGain: 3.80,             // V1.1 增益 2.60 -> 3.80
    effectiveScaleRatioCap: 1.45,    // min(anchor * 1.45, 0.30)
    effectiveScaleAbsCap: 0.30,
    rampInMs: 0,                     // V1.1 取消 ramp (0ms，改前 250ms)

    // 距离分区与锚定引导（宽高比校正同口径）
    minPalmScale: 0.058,             // 极远保护
    anchorAllowMin: 0.12,            // V1.2: 0.14 -> 0.12
    anchorReadyMin: 0.15,            // V1.2: 0.16 -> 0.15 就绪理想区下限 (~48cm)
    anchorReadyMax: 0.22,            // V1.2: 0.19 -> 0.22 就绪理想区上限 (~33cm，覆盖正常单手持机距离)
    anchorAllowMax: 0.24,            // V1.2: 0.20 -> 0.24 (>0.24 提示略近，但 <0.285 均允许顺畅张掌锚定)
    anchorHardMax: 0.285,            // V1.2: 允许新抓锚定硬上限（与 zoneWarnMax=0.29 衔接，彻底消除写着能抓实际拒抓的盲区）
    distEstK: 7.2,                   // 距离估算 k/scale (cm)
    zoneNormalMax: 0.25,             // <= 0.25 正常驱动
    zoneWarnMax: 0.29,               // 0.25–0.29 接近轻提示「往后一点」；>= 0.29 近距保护
    maxPalmScale: 0.36,              // V1 兼容保留

    // 跳点、冻结保持与恢复窗口
    outlierPalmJump: 0.20,
    outlierScaleJump: 0.25,
    shortLostJumpMax: 0.08,          // 短失手复归掌心跳变门槛 < 0.08 画幅
    nearHoldWindowMs: 600,           // 有近距证据保留接管资格 600ms
    normalHoldWindowMs: 600,         // V1.6: 180->600，真机慢帧下 180ms 窗内凑不齐恢复帧会永久卡死
    lostHandTimeoutMs: 220,          // V1 兼容保留
    recoverNeedFrames: 2,            // V1.6: 3->2，慢帧真机恢复更易达成
    recoverMaxDistShortSide: 0.12,   // 离最后可信位置 <= 短边 12%
    recoverScaleRatioMin: 0.65,
    recoverScaleRatioMax: 1.35,

    // 近距丢手推断与顶部大字提示滞回
    nearInferLookbackMs: 250,
    nearInferScaleHigh: 0.28,
    nearInferScaleMid: 0.23,
    nearInferGrowthWindowMs: 200,
    nearInferGrowthRatio: 0.10,
    nearEmptyTriggerMs: 95,          // 空帧持续 80–120ms 即显示「试着把手往后一点」
    nearReasonMemoryMs: 1200,        // 近端原因记忆 1.2s
    promptMinShowMs: 350,            // 提示最少显示 350ms
    promptClearScale: 0.23,          // 恢复后 scale < 0.23
    promptClearHoldMs: 200,          // 持续 200ms 清除

    // 防串轴（V1.1 修 zoomGain 累计被扣偏移不补回）
    crossAxis: {
      velTauMs: 60,                  // 速度 EMA τ60ms
      evidenceMs: 40,                // 证据持续约 40ms
      downTauMs: 40,                 // 降权 τ40ms
      recoverTauMs: 100,             // 恢复 τ100ms
      scaleVelSuppressThresh: 0.30,  // 推拉主导：尺度速 >= 0.30 ln/s
      palmVelQuietThresh: 0.12,      // 且掌速 <= 0.12 画幅/s
      rotSuppressedGain: 0.35,       // -> rotGain 压到 0.35
      palmVelSuppressThresh: 0.28,   // 平移主导：掌速 >= 0.28 画幅/s
      scaleVelQuietThresh: 0.14,     // 且尺度速 <= 0.14 ln/s
      zoomSuppressedGain: 0.45,      // -> zoomGain 压到 0.45
      minGain: 0.25,                 // V1 兼容保留
    },

    // V2.0 捏合开关昼夜（真机放宽）：原始指尖距/掌宽，进 <=0.45（V1.9 为 0.34，
    // 真机指尖碰一起比值仍常在 0.35~0.45），松开 >0.58 才重新武装，防保持连跳
    pinchToggleEnter: 0.45,
    pinchToggleExit: 0.58,
    toggleCooldownMs: 1500,
    zoomStatusHoldMs: 160,

    // 默认关闭的实验开关
    flags: {
      pinchControl: false,           // ?pinch=1
      predictRot: false,             // ?predict=1
      predictHorizonMs: 19,          // 18~20ms
      predictMaxNorm: 0.005,         // 封顶 0.005 画幅 (~1.1°)
    },
  },

  // MediaPipe Hand Landmarker 识别与调度参数
  hand: {
    // 模型吃未镜像全帧，MediaPipe 手模型按镜像自拍语义输出标签，
    // 因此 flipHandednessLabel=true 仅校正未镜像帧的显示标签（支持 ?fliphand=0|1）
    flipHandednessLabel: true,
    minHandDetectionConfidence: 0.55, // 改前 0.60
    minHandPresenceConfidence: 0.50,  // 改前 0.60
    minTrackingConfidence: 0.55,      // 保持 0.55
    lowConfPreset: {
      minHandDetectionConfidence: 0.50,
      minHandPresenceConfidence: 0.45,
      minTrackingConfidence: 0.45,
    },
    videoRequest: {
      width: 640,
      height: 480,
      idealFps: 30,
      maxFps: 30,
    },
    defaultLongSide: 480,            // 送模长边 480 (?res=512 实验开关)
    padScaleFlag: 1.0,               // ?pad=0.85 时缩进喂图实验，默认 1.0 关
    // 双向升降档阶梯：480@30 -> 384@30 -> 384@24 -> 384@20 -> 384@15
    ladder: [
      { longSide: 480, targetHz: 30, maxE2eP95Ms: 46, minRatioHz: 0.80 },
      { longSide: 384, targetHz: 30, maxE2eP95Ms: 48, minRatioHz: 0.80 },
      { longSide: 384, targetHz: 24, maxE2eP95Ms: 56, minRatioHz: 0.80 },
      { longSide: 384, targetHz: 20, maxE2eP95Ms: 66, minRatioHz: 0.80 },
      { longSide: 384, targetHz: 15, maxE2eP95Ms: 85, minRatioHz: 0.75 },
    ],
    governor: {
      windowMs: 3000,                // 3s 健康窗
      downgradeWindows: 2,           // 连续 2 窗超标降档
      upgradeHoldMs: 15000,          // 稳定 15s 试升档
      cooldownMs: 30000,             // 失败冷却 30s
    },
    workerProbe: {
      maxTransferP95Ms: 6,
      maxRenderP95Ms: 20,
      maxE2eWorsenMs: 10,
      maxHzDropRatio: 0.05,
      minRenderImproveMs: 4,
    },
    desktopVideo: { width: 640, height: 480, fps: 30, maxLongSide: 480, targetHz: 30 },
    mobileVideo: { width: 640, height: 480, fps: 30, maxLongSide: 480, targetHz: 30 },
    fallbackHzSteps: [24, 20, 15],
  },

  // WebGL 渲染性能档位（保持不变）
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
    frameBudgetMs: 21.5,
    downgradeHoldSec: 2.5,
    healthyFrameMs: 17.2,
    upgradeHoldSec: 10.0,
    cooldownSec: 5.0,
  },

  storageKeys: {
    onboardingDone: 'ssck_onboard_v1',
  },
};

/**
 * 按 URL 查询参数应用一键回滚 (?preset=v1) 与默认关闭的实验开关
 */
export function applyUrlFlagsToConfig(params) {
  // 先恢复 V1.2 标准默认值，避免多次调用或 A/B 切换残留状态
  CONFIG.presetName = 'v1.6';
  CONFIG.gesture.useV1LegacyMode = false;
  CONFIG.filters.useLegacyDerivativeBug = false;
  CONFIG.filters.palmMinCutoff = 1.45;
  CONFIG.filters.palmBeta = 13.0;
  CONFIG.filters.palmDCutoff = 3.0;
  CONFIG.filters.palmMaxCutoff = 12.0;
  CONFIG.filters.palmNoiseFloor = 0.025;
  CONFIG.filters.scaleMinCutoff = 1.3;
  CONFIG.filters.scaleBeta = 16.0;
  CONFIG.filters.scaleDCutoff = 3.0;
  CONFIG.filters.scaleMaxCutoff = 12.0;
  CONFIG.filters.scaleNoiseFloor = 0.05;
  CONFIG.gesture.scaleZoomGain = 3.80;
  CONFIG.gesture.rampInMs = 0;
  CONFIG.gesture.flags.pinchControl = false;
  CONFIG.gesture.flags.predictRot = false;
  CONFIG.hand.flipHandednessLabel = true;
  CONFIG.hand.minHandDetectionConfidence = 0.55;
  CONFIG.hand.minHandPresenceConfidence = 0.50;
  CONFIG.hand.minTrackingConfidence = 0.55;
  CONFIG.hand.defaultLongSide = 480;
  CONFIG.hand.ladder[0].longSide = 480;
  CONFIG.hand.videoRequest.idealFps = 30;
  CONFIG.hand.videoRequest.maxFps = 30;
  CONFIG.hand.padScaleFlag = 1.0;
  CONFIG.hand.mobileVideo = { width: 640, height: 480, fps: 30, maxLongSide: 480, targetHz: 30 };

  if (!params) return CONFIG;

  if (params.get('preset') === 'v1') {
    CONFIG.presetName = 'v1';
    CONFIG.gesture.useV1LegacyMode = true;
    CONFIG.filters.useLegacyDerivativeBug = true;
    CONFIG.filters.palmMinCutoff = 1.0;
    CONFIG.filters.palmBeta = 0.012;
    CONFIG.filters.palmDCutoff = 1.0;
    CONFIG.filters.scaleMinCutoff = 0.6;
    CONFIG.filters.scaleBeta = 0.008;
    CONFIG.filters.scaleDCutoff = 1.0;
    CONFIG.gesture.scaleZoomGain = 2.60;
    CONFIG.gesture.rampInMs = 250;
    CONFIG.hand.minHandDetectionConfidence = 0.60;
    CONFIG.hand.minHandPresenceConfidence = 0.60;
    CONFIG.hand.minTrackingConfidence = 0.55;
    CONFIG.hand.mobileVideo = { width: 480, height: 360, fps: 30, maxLongSide: 384, targetHz: 20 };
  }

  if (params.get('conf') === 'low') {
    Object.assign(CONFIG.hand, CONFIG.hand.lowConfPreset);
  }
  if (params.get('res') === '512') {
    CONFIG.hand.defaultLongSide = 512;
    CONFIG.hand.ladder[0].longSide = 512;
  }
  if (params.get('fps') === '60') {
    CONFIG.hand.videoRequest.idealFps = 60;
    CONFIG.hand.videoRequest.maxFps = 60;
  }
  if (params.get('pad') === '0.85') {
    CONFIG.hand.padScaleFlag = 0.85;
  }
  if (params.get('pinch') === '1') {
    CONFIG.gesture.flags.pinchControl = true;
  }
  if (params.get('predict') === '1') {
    CONFIG.gesture.flags.predictRot = true;
  }
  if (params.has('fliphand') || params.has('flipHand')) {
    const v = params.has('flipHand') ? params.get('flipHand') : params.get('fliphand');
    CONFIG.hand.flipHandednessLabel = v !== '0' && v !== 'false';
  }
  return CONFIG;
}

export function detectIsMobileDevice() {
  const smallScreen = Math.min(window.innerWidth, window.innerHeight) <= 620;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touchUA = /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || '');
  return smallScreen || (coarse && touchUA);
}
