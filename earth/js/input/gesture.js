/**
 * 隔空手势核心处理器 V1.1 (js/input/gesture.js)
 * 完整落实 BRIEF-V1.1-FINAL 第一/二/三批核心机制：
 * - V1.5 抓取/松手退回 V1 简单判断：数非拇指伸直根数（>=3 张掌、<=1 握拳），
 *   五指身份/E 值状态只作备选张掌证据与骨架显示，绝不单独拦截抓取；
 *   palmTrusted、锚定距离窗、namedPose、时间制确认均不再挡抓取（太近只提示）
 * - 近距离分区状态机（<=0.25 正常 / 0.25-0.29 轻提示 / >=0.29 近距保护封顶保旋转）
 * - 丢手/跳点首帧立即冻结保持（默认 600ms / 真握拳快放），3 帧原地重锚零跳变
 * - 近距丢手推断（250ms 内 >=0.28 或 >=0.23 增 >=10% 伴贴边 -> 空帧 ~95ms 弹大字提示，350ms 最短显示，200ms 滞回清除）
 * - 修复版二维共速 One Euro 掌心滤波 + 五距离中位数比值 ln(scale) One Euro 滤波（真实 mediaTime dt）
 * - 二维位移滞回旋转死区（0.0026 启动，100ms 窗直径 <=0.0018 且速度 <0.018 重锁）
 * - 缩放位置滞回 ±0.015 + 3.8 倍增益 + min(anchor*1.45, 0.30) 封顶 + 防串轴累计被扣偏移不补回
 * - 支持 10 秒 landmarks 环形缓冲供 ?debug=1 一键导出 JSON，支持 ?preset=v1 一键回滚对照
 */
import { CONFIG } from '../config.js';
import { OneEuroFilter, OneEuroFilter2D, applySoftDeadzone } from './filters.js';
import { FingerStateTracker, computeMedianScaleRatio } from './fingers.js';

const LEGACY_FINGERS = [
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function cosAngle3D(a, b, c) {
  const ux = a.x - b.x, uy = a.y - b.y, uz = (a.z || 0) - (b.z || 0);
  const vx = c.x - b.x, vy = c.y - b.y, vz = (c.z || 0) - (b.z || 0);
  const nu = Math.hypot(ux, uy, uz);
  const nv = Math.hypot(vx, vy, vz);
  if (nu < 1e-6 || nv < 1e-6) return 1;
  return (ux * vx + uy * vy + uz * vz) / (nu * nv);
}

export function countExtendedFingers(landmarks) {
  const wrist = landmarks[0];
  let extended = 0;
  for (let f = 0; f < LEGACY_FINGERS.length; f++) {
    const [mcpIdx, pipIdx, dipIdx, tipIdx] = LEGACY_FINGERS[f];
    const mcp = landmarks[mcpIdx], pip = landmarks[pipIdx], dip = landmarks[dipIdx], tip = landmarks[tipIdx];
    const dWristMcp = dist2D(wrist, mcp);
    const dWristPip = dist2D(wrist, pip);
    const dWristTip = dist2D(wrist, tip);
    const cosPip = cosAngle3D(mcp, pip, dip);
    const cosDip = cosAngle3D(pip, dip, tip);
    if (dWristTip > dWristMcp * 1.48 && dWristTip > dWristPip * 1.12 && cosPip < -0.62 && cosDip < -0.52) {
      extended++;
    }
  }
  return extended;
}

/**
 * V1.5 张掌/握拳分类：V1 几何数指为主路径，五指 E 状态为备选路径（任一成立即张掌）。
 * 真机上任一单项指标（E 临界、手指贴边失信、掌点贴边）都不能单独把抓取卡死。
 */
export function classifyPalmPose(landmarks, snap) {
  const ext = countExtendedFingers(landmarks);
  const longExtended = snap?.longExtendedCount ?? 0;
  const longHalf = snap?.longHalfCount ?? 0;
  const longCurled = snap?.longCurledCount ?? 0;
  const isOpen =
    ext >= 3 ||
    longExtended >= 3 ||
    (ext >= 2 && longExtended >= 2 && longCurled === 0) ||
    (ext >= 2 && longExtended + longHalf >= 3 && longCurled === 0);
  const isFist = !isOpen && ext <= 1 && longExtended <= 1;
  return { ext, isOpen, isFist };
}

/**
 * V2.0 ✌️ 姿态（真机放宽）：食指+中指竖起、无名指+小指收起（拇指不限）。
 * V1.8 要求食/中 trusted+extended 且无/小必须 curled，真机上无/小常判 half、
 * 食/中微弯判 half、单指贴边失信，整段过不了（抓取走原始几何所以能用，
 * ✌️/捏合走状态机所以双双没反应）。改用 E 值容忍带：
 * 竖起 = extended 或 half 且 E>=0.74；收起 = curled 或 half 且 E<=0.82。
 * 张掌时无/小 E≈0.9+ 仍被排除，不误触；不要求 trusted（state 已知即可）。
 */
export function classifyPeacePose(snap) {
  const f = snap?.fingers;
  if (!f) return false;
  const up = (k) => {
    const x = f[k]; if (!x || x.state === 'unknown') return false;
    if (x.state === 'extended') return true;
    return x.state === 'half' && (x.smoothE ?? 0) >= 0.74;
  };
  const down = (k) => {
    const x = f[k]; if (!x || x.state === 'unknown') return false;
    if (x.state === 'curled') return true;
    return x.state === 'half' && (x.smoothE ?? 1) <= 0.82;
  };
  return up('index') && up('middle') && down('ring') && down('pinky');
}

export function extractPalmMetrics(landmarks) {
  const p0 = landmarks[0], p5 = landmarks[5], p9 = landmarks[9], p13 = landmarks[13], p17 = landmarks[17];
  const rawX = (p0.x + p5.x + p9.x + p13.x + p17.x) * 0.2;
  const rawY = (p0.y + p5.y + p9.y + p13.y + p17.y) * 0.2;
  const knuckleWidth = dist2D(p5, p17);
  const palmLength = dist2D(p0, p9);
  return {
    x: 1.0 - rawX,
    y: rawY,
    scale: Math.sqrt(Math.max(1e-6, knuckleWidth * palmLength)),
  };
}

function mapActiveZone(u01) {
  const span = CONFIG.gesture.activeZoneRatio;
  const norm = (u01 - 0.5) / span;
  return Math.max(-0.62, Math.min(0.62, norm));
}

export class GestureProcessor {
  constructor(controller) {
    this.controller = controller;
    this.enabled = false;
    this.fingerTracker = new FingerStateTracker();

    this.palmFilter2D = new OneEuroFilter2D();
    this.logScaleFilter = new OneEuroFilter();
    this.absScaleFilter = new OneEuroFilter();
    this._syncFilterConfigs();

    this.recordBuffer = [];
    this.peaceCooldownUntilMs = 0;
    this.pinchCooldownUntilMs = 0;
    this.resetAll();
  }

  _syncFilterConfigs() {
    const f = CONFIG.filters;
    this.palmFilter2D.configure({
      minCutoff: f.palmMinCutoff,
      beta: f.palmBeta,
      dCutoff: f.palmDCutoff,
      maxCutoff: f.palmMaxCutoff ?? 12.0,
      noiseFloor: f.legacyBug || f.useLegacyDerivativeBug ? 0 : (f.palmNoiseFloor ?? 0.025),
      legacyBug: f.useLegacyDerivativeBug,
    });
    this.logScaleFilter.configure({
      minCutoff: f.scaleMinCutoff,
      beta: f.scaleBeta,
      dCutoff: f.scaleDCutoff,
      maxCutoff: f.scaleMaxCutoff ?? 10.0,
      noiseFloor: f.useLegacyDerivativeBug ? 0 : (f.scaleNoiseFloor ?? 0.07),
      legacyBug: f.useLegacyDerivativeBug,
    });
    this.absScaleFilter.configure({
      minCutoff: f.scaleMinCutoff,
      beta: f.scaleBeta,
      dCutoff: f.scaleDCutoff,
      maxCutoff: f.scaleMaxCutoff ?? 10.0,
      noiseFloor: 0.01,
      legacyBug: f.useLegacyDerivativeBug,
    });
  }

  resetAll() {
    this._syncFilterConfigs();
    this.fingerTracker.reset();

    this.state = 'NO_HAND'; // 'NO_HAND' | 'IDLE_HAND' | 'GRABBED' | 'FROZEN_HOLD' | 'FIST' | 'TOO_FAR' | 'TOO_CLOSE'
    this.rangeZone = 'NONE'; // 'NONE' | 'TOO_FAR' | 'ANCHOR_GUIDE' | 'NORMAL' | 'APPROACHING' | 'NEAR_PROTECT'
    this.openStreak = 0;
    this.fistStreak = 0;
    this.notOpenStreak = 0;

    this.poseTimer = { type: null, startMs: 0, frames: 0 };

    this.lastSeenMs = -1e9;
    this.lastMediaTimeSec = null;
    this.syntheticTimeSec = 0;
    this.inputWidth = 640;
    this.inputHeight = 480;

    this.rawPrev = null;
    this.lastTrustedPalm = null; // { x, y, scale, scaleDistances, ms }
    this.scaleHistory = []; // [{ ms, scale, tipNearEdge }]
    this.nearEvidenceUntilMs = -1e9;

    // 冻结保持与恢复窗口
    this.freezeHold = null; // { startMs, windowMs, releaseWithInertia, recoverFrames }

    // 锚点与驱动状态
    this.anchor = null;
    this.accumLon = 0;
    this.accumLat = 0;
    this.accumLogZoom = 0;
    this.zoomStatusUntilMs = 0;

    // 二维旋转位移滞回
    this.rotLock = {
      locked: true,
      refX: 0,
      refY: 0,
      prevCommitX: 0,
      prevCommitY: 0,
      recentPts: [], // [{ ms, x, y }]
    };

    // 缩放位置滞回锁 + 防串轴累计偏移（纯增量积分，恢复零补回）
    this.scaleLock = {
      locked: true,
      ref: 0,
      prevCommit: 0,
      recentPts: [], // [{ ms, v }]
    };
    this.compLogScale = 0;
    this.suppressedScaleOffset = 0;
    this.boundaryClampOffset = 0;
    this.prevRawLogS = 0;
    this.prevFiltLogS = 0;
    this.wasSuppressedByPan = false;
    this.scaleCapHit = false;

    // 防串轴动态增益与速度 EMA
    this.emaPalmSpeed = 0;
    this.emaScaleSpeed = 0;
    this.crossEvidence = { mode: 'none', ms: 0 };
    this.rotGain = 1.0;
    this.zoomGain = 1.0;

    // UI 提示与大字强提示横幅状态
    this.hintText = '';
    this.anchorGuideInfo = { ready: false, distCm: 0, scale: 0, label: '' };
    this.banner = {
      active: false,
      level: 'none', // 'none' | 'mild' | 'strong'
      text: '',
      shownAtMs: 0,
      belowClearSinceMs: null,
    };
    this.emptyFrameSinceMs = null;

    this.palmPos = { x: 0.5, y: 0.5 };
    this.palmScale = 0;
    this.extendedCount = 0;
    // V1.8 ✌️ 晃动开关航线：routesVisible/toggleCount 跨 reset 保留
    // （停用手势再启用不应把用户关掉的航线又打开）。
    this.routesVisible = this.routesVisible ?? true;
    this.routesToggleCount = this.routesToggleCount ?? 0;
    this.peacePose = false;
    this.peaceStreak = 0;
    this.peaceMissStreak = 0;
    this.peaceArmed = true; // 触发后须先解除 ✌️（>=2 帧非 ✌️ 或丢手）才重新武装，防连跳
    this.peaceTrack = null; // { startMs, pts:[{ms,x,y}], path, reversed }
    // V1.9 捏合开关昼夜：默认无昼夜（均匀光照），拇指+食指捏合切换；跨 reset 保留
    this.dayNightOn = this.dayNightOn ?? false;
    this.dayNightToggleCount = this.dayNightToggleCount ?? 0;
    this.pinchPose = false;
    this.pinchStreak = 0;
    this.pinchReleaseStreak = 0;
    this.pinchArmed = true; // 触发后须松开（指尖距 > exit，>=2 帧）或丢手才重新武装，防保持捏合连跳
    // V1.7 真机诊断读数（DeepSeek 审查建议）：没抓取时明确记录卡在哪，
    // 区分「没抓取」与「抓了但驱动没输出」；帧异常计数跨 reset 保留。
    const prevErrors = this.debug?.frameErrors || 0;
    const prevLastError = this.debug?.lastFrameError || '';
    this.debug = {
      build: 'v2.1',
      routesVisible: this.routesVisible,
      dayNightOn: this.dayNightOn,
      pinchPose: false,
      pinchRatio: 1,
      pinchReason: 'no-hand',
      peacePose: false,
      peaceRange: 0,
      peaceReason: 'no-hand',
      ext: 0,
      isOpen: false,
      isFist: false,
      longExtended: 0,
      distCm: 0,
      activeSource: 'none',
      noGrabReason: 'no-hand',
      anchorFailReason: '',
      frameErrors: prevErrors,
      lastFrameError: prevLastError,
      lastPacketAgeMs: -1,
    };
    this.landmarks = null;
    this.worldLandmarks = null;
    this.fingerSnapshot = this.fingerTracker.getSnapshot(0);

    this.palmFilter2D.reset();
    this.logScaleFilter.reset();
    this.absScaleFilter.reset();
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (!this.enabled) {
      if (this.state === 'GRABBED' || this.state === 'FROZEN_HOLD') {
        this.controller.endGestureHold({ withInertia: false });
      }
      this.resetAll();
    }
  }

  _normalizePacket(packetOrLandmarks, timestampMsArg) {
    if (packetOrLandmarks && !Array.isArray(packetOrLandmarks) && typeof packetOrLandmarks === 'object') {
      const ts = Number.isFinite(packetOrLandmarks.timestampMs)
        ? packetOrLandmarks.timestampMs
        : timestampMsArg;
      return {
        landmarks: packetOrLandmarks.landmarks || null,
        worldLandmarks: packetOrLandmarks.worldLandmarks || null,
        handedness: packetOrLandmarks.handedness || null,
        inputWidth: packetOrLandmarks.inputWidth || 640,
        inputHeight: packetOrLandmarks.inputHeight || 480,
        mediaTimeSec: Number.isFinite(packetOrLandmarks.mediaTimeSec)
          ? packetOrLandmarks.mediaTimeSec
          : null,
        timestampMs: ts,
      };
    }
    return {
      landmarks: Array.isArray(packetOrLandmarks) ? packetOrLandmarks : null,
      worldLandmarks: null,
      handedness: null,
      inputWidth: 640,
      inputHeight: 480,
      mediaTimeSec: null,
      timestampMs: timestampMsArg,
    };
  }

  _recordLandmarkFrame(pkt) {
    const cutoffMs = pkt.timestampMs - 10000;
    while (this.recordBuffer.length > 0 && this.recordBuffer[0].t < cutoffMs) {
      this.recordBuffer.shift();
    }
    if (this.recordBuffer.length >= 360) {
      this.recordBuffer.shift();
    }
    const compactLm = pkt.landmarks
      ? pkt.landmarks.map((p) => [+p.x.toFixed(4), +p.y.toFixed(4), +(p.z || 0).toFixed(4)])
      : null;
    this.recordBuffer.push({
      t: Math.round(pkt.timestampMs),
      m: pkt.mediaTimeSec !== null ? +pkt.mediaTimeSec.toFixed(4) : null,
      w: pkt.inputWidth,
      h: pkt.inputHeight,
      hand: this.fingerSnapshot?.handednessLabel || '待确认',
      state: this.state,
      scale: +this.palmScale.toFixed(4),
      lm: compactLm,
    });
  }

  exportRecentLandmarksJson() {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        preset: CONFIG.presetName,
        frameCount: this.recordBuffer.length,
        frames: this.recordBuffer,
      },
      null,
      2
    );
  }

  onDetectionResult(packetOrLandmarks, timestampMsArg = performance.now()) {
    if (!this.enabled) return;
    const pkt = this._normalizePacket(packetOrLandmarks, timestampMsArg);
    this.inputWidth = pkt.inputWidth;
    this.inputHeight = pkt.inputHeight;

    const nowMs = pkt.timestampMs;

    // 计算真实采样时间轴 tFilterSec（优先摄像头 mediaTime 差分）
    let dtFilterSec = 1 / 30;
    if (pkt.mediaTimeSec !== null && this.lastMediaTimeSec !== null) {
      const dm = pkt.mediaTimeSec - this.lastMediaTimeSec;
      if (dm > 0.002 && dm < 0.25) {
        dtFilterSec = dm;
      } else if (this.lastSeenMs > 0) {
        dtFilterSec = Math.max(0.005, Math.min(0.25, (nowMs - this.lastSeenMs) * 0.001));
      }
      this.lastMediaTimeSec = pkt.mediaTimeSec;
    } else {
      if (pkt.mediaTimeSec !== null) this.lastMediaTimeSec = pkt.mediaTimeSec;
      if (this.lastSeenMs > 0 && nowMs > this.lastSeenMs) {
        dtFilterSec = Math.max(0.005, Math.min(0.25, (nowMs - this.lastSeenMs) * 0.001));
      }
    }
    this.syntheticTimeSec += dtFilterSec;
    const tSec = this.syntheticTimeSec;

    // 空帧分支
    if (!pkt.landmarks || pkt.landmarks.length < 21) {
      // 丢手视为 ✌️ 解除：重新武装航线开关
      this.peacePose = false;
      this.peaceStreak = 0;
      this.peaceMissStreak = 3;
      this.debug.peacePose = false;
      this.debug.peaceReason = 'no-hand';
      this.debug.peaceRange = 0;
      this.peaceArmed = true;
      this.peaceTrack = null;
      // 丢手视为捏合松开：重新武装昼夜开关
      this.pinchPose = false;
      this.pinchStreak = 0;
      this.pinchReleaseStreak = 2;
      this.debug.pinchPose = false;
      this.debug.pinchReason = 'no-hand';
      this.pinchArmed = true;
      this.landmarks = null;
      this.worldLandmarks = null;
      this.fingerSnapshot = this.fingerTracker.update({
        landmarks: null,
        timestampMs: nowMs,
      });
      if (CONFIG.gesture.useV1LegacyMode) {
        this._onLegacyV1Result(null, nowMs);
      } else {
        this._handleMissingOrInvalidFrame(nowMs);
      }
      this._recordLandmarkFrame(pkt);
      return;
    }

    this.landmarks = pkt.landmarks;
    this.worldLandmarks = pkt.worldLandmarks;
    this.emptyFrameSinceMs = null;

    const snap = this.fingerTracker.update({
      landmarks: pkt.landmarks,
      worldLandmarks: pkt.worldLandmarks,
      handedness: pkt.handedness,
      inputWidth: pkt.inputWidth,
      inputHeight: pkt.inputHeight,
      timestampMs: nowMs,
    });
    this.fingerSnapshot = snap;
    const pose = classifyPalmPose(pkt.landmarks, snap);
    this.poseClass = pose;
    this.extendedCount = pose.ext;
    this.debug.ext = pose.ext;
    this.debug.isOpen = pose.isOpen;
    this.debug.isFist = pose.isFist;
    this.debug.longExtended = snap.longExtendedCount ?? 0;
    this.debug.activeSource = this.controller.activeSource || 'none';
    // V1.8 ✌️ 晃动开关航线（只在未抓取时生效，见 _updatePeaceToggle）
    this._updatePeaceToggle(nowMs, snap, pose);
    // V1.9 捏合开关昼夜（只在未抓取时生效，见 _updatePinchToggle）
    this._updatePinchToggle(nowMs, snap, pose, pkt.landmarks);

    if (CONFIG.gesture.useV1LegacyMode) {
      this._onLegacyV1Result(pkt.landmarks, nowMs);
      this._recordLandmarkFrame(pkt);
      return;
    }

    this._updatePoseStreaks(pose);
    // V1.5：palmTrustedCount 只影响骨架显示与掌心估算，不再拦截抓取/驱动。
    // 记录近距历史证据（用于丢手原因推断，握拳松手或正常距离移出绝不打近距标记）
    const rawScale = snap.legacyCompatibleScale;
    this._recordScaleEvidence(nowMs, rawScale, snap.tipNearEdgeCount, pose.isFist);

    // 跳点检测：不再静默重锚，若在 GRABBED 或 FROZEN_HOLD 下走冻结/恢复判定！
    let isJumpOutlier = false;
    if (this.rawPrev && nowMs - this.lastSeenMs < 250) {
      const jumpPos = Math.hypot(snap.palmMirrorX - this.rawPrev.x, snap.palmMirrorY - this.rawPrev.y);
      const jumpScale =
        Math.abs(rawScale - this.rawPrev.scale) / Math.max(0.02, this.rawPrev.scale);
      if (
        jumpPos > CONFIG.gesture.outlierPalmJump ||
        jumpScale > CONFIG.gesture.outlierScaleJump
      ) {
        isJumpOutlier = true;
      }
    }
    this.rawPrev = { x: snap.palmMirrorX, y: snap.palmMirrorY, scale: rawScale };
    this.lastSeenMs = nowMs;

    if (isJumpOutlier && (this.state === 'GRABBED' || this.state === 'FROZEN_HOLD')) {
      this._enterOrStepFreezeHold(nowMs);
      this._stepFreezeRecovery(nowMs, snap, tSec);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 若当前处于 FROZEN_HOLD，检验是否满足恢复窗内的平滑恢复条件（或真握拳直接释放）
    if (this.state === 'FROZEN_HOLD') {
      if (pose.isFist && this.fistStreak >= CONFIG.gesture.exitFistCount) {
        this.controller.endGestureHold({ nowMs });
        this.freezeHold = null;
        this.state = 'FIST';
        this.anchor = null;
        this._recordLandmarkFrame(pkt);
        return;
      }
      // V1.6：冻结期掌心位置跟随手更新（旧版不更新，掌心光标冻住不动，
      // 且恢复位置核对拿旧位置比移动中的手，永远过不了、恢复不了）。
      this.palmPos = { x: snap.palmMirrorX, y: snap.palmMirrorY };
      this.palmScale = rawScale;
      this.lastTrustedPalm = {
        x: snap.palmMirrorX,
        y: snap.palmMirrorY,
        scale: rawScale,
        scaleDistances: snap.scaleDistances,
        ms: nowMs,
      };
      this._stepFreezeRecovery(nowMs, snap, tSec, pose);
      this._updateBannerHysteresis(nowMs, rawScale, false);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 正常滤波更新：掌心二维共速 One Euro + 绝对尺度滤波
    const filtPalm = this.palmFilter2D.filter(snap.palmMirrorX, snap.palmMirrorY, tSec);
    const filtAbsScale = this.absScaleFilter.filter(rawScale, tSec);
    this.palmPos = filtPalm;
    this.palmScale = filtAbsScale;

    // 最近一帧掌心（不要求掌点全可信），供丢手冻结恢复做位置/尺度一致性核对
    this.lastTrustedPalm = {
      x: snap.palmMirrorX,
      y: snap.palmMirrorY,
      scale: rawScale,
      scaleDistances: snap.scaleDistances,
      ms: nowMs,
    };

    // 触控抢占检测
    if (
      this.state === 'GRABBED' &&
      this.anchor &&
      (this.controller.activeSource !== 'gesture' ||
        this.controller.pointerOverrideCounter !== this.anchor.overrideToken)
    ) {
      this.state = 'IDLE_HAND';
      this.anchor = null;
      this.poseTimer = { type: null, startMs: 0, frames: 0 };
    }

    // 未抓握态：锚定距离引导 + 张掌进入判定
    if (this.state !== 'GRABBED') {
      this._handleUngrabbedState(nowMs, snap, filtPalm, filtAbsScale, tSec, pose);
      this._updateBannerHysteresis(nowMs, filtAbsScale, false);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 已抓握态：先判分区（正常 <=0.25 / 接近 0.25-0.29 / 近距保护 >=0.29 或掌根贴边）
    const inNearProtect =
      filtAbsScale >= CONFIG.gesture.zoneWarnMax || snap.palmRootNearEdge;
    const inApproaching = !inNearProtect && filtAbsScale > CONFIG.gesture.zoneNormalMax;

    if (inNearProtect) {
      this.rangeZone = 'NEAR_PROTECT';
      this.nearEvidenceUntilMs = nowMs + CONFIG.gesture.nearReasonMemoryMs;
      this._triggerBanner(nowMs, 'strong', '手太近了，往后一点');
      this.hintText = '往后一点';
    } else if (inApproaching) {
      this.rangeZone = 'APPROACHING';
      this.nearEvidenceUntilMs = nowMs + CONFIG.gesture.nearReasonMemoryMs * 0.6;
      this.hintText = '往后一点';
    } else {
      this.rangeZone = 'NORMAL';
      this.hintText = '';
    }

    // 抓握退出判定（V1 简单逻辑）：握拳（伸直 <=1）连续 exitFistCount 帧松手；
    // 半握保持抓握不松手；太近只提示，不因非张掌误松手。
    if (
      this.fistStreak >= CONFIG.gesture.exitFistCount ||
      this.notOpenStreak >= CONFIG.gesture.exitGeneralCount
    ) {
      this.nearEvidenceUntilMs = -1e9;
      this.controller.endGestureHold({ nowMs });
      this.state = 'FIST';
      this.anchor = null;
      this.hintText = '';
      this._updateBannerHysteresis(nowMs, filtAbsScale, false);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 握拳确认期间保留最后一次张掌驱动，避免用变形的掌点驱动视角。
    if (pose.isFist) {
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 四点锚定后第一次补齐掌点，原地切回完整掌心与五距离基准。
    if (snap.allScalePairsValid && this.anchor.scaleDistances.includes(null)) {
      this.palmFilter2D.reset();
      this.absScaleFilter.reset();
      this.palmPos = this.palmFilter2D.filter(snap.palmMirrorX, snap.palmMirrorY, tSec);
      this.palmScale = this.absScaleFilter.filter(rawScale, tSec);
      this._anchorAtCurrentViewV11(this.palmPos, this.palmScale, snap.scaleDistances, nowMs, tSec);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 执行抓握驱动（旋转 + 推拉缩放）
    this._driveGrabbedV11({
      nowMs,
      dtSec: dtFilterSec,
      tSec,
      snap,
      filtPalm,
      filtAbsScale,
      inNearProtect,
    });
    this._updateBannerHysteresis(nowMs, filtAbsScale, inNearProtect);
    this._recordLandmarkFrame(pkt);
  }

  /**
   * V2.0 ✌️ 晃一次开关航线。只在未抓取时生效；保持不动不触发；
   * 触发后须解除才能再触发。真机放宽：摆幅 0.06->0.035 画幅、
   * 累计路径 0.11->0.07、轨迹窗 900->1400ms（适配低帧率采样漏折返）、
   * 左右/上下晃都算（任一轴）、单帧识别闪断（<=2 帧）不清轨迹。
   * debug.peaceRange/peaceReason 记录最近摆幅与没触发原因供诊断面板。
   */
  _updatePeaceToggle(nowMs, snap, pose) {
    const isPeace = classifyPeacePose(snap);
    this.peacePose = isPeace;
    this.debug.peacePose = isPeace;

    const eligible =
      this.state !== 'GRABBED' &&
      this.state !== 'FROZEN_HOLD' &&
      this.controller.activeSource !== 'pointer';

    if (!isPeace) {
      this.peaceMissStreak++;
      this.debug.peaceReason = 'not-peace';
      if (this.peaceMissStreak >= 3) {
        this.peaceArmed = true;
        this.peaceTrack = null;
        this.peaceStreak = 0;
        this.debug.peaceRange = 0;
      }
      return;
    }
    this.peaceMissStreak = 0;
    this.peaceStreak++;
    if (!eligible) { this.debug.peaceReason = 'grabbed'; return; }
    if (!this.peaceArmed) { if (this.debug.peaceReason !== 'toggled') this.debug.peaceReason = 'not-released'; return; }
    if (this.peaceStreak < 2) { this.debug.peaceReason = 'confirming'; return; }

    if (nowMs < this.peaceCooldownUntilMs) {
      this.peaceTrack = null;
      this.debug.peaceReason = 'cooldown';
      return;
    }

    const x = snap.palmMirrorX;
    const y = snap.palmMirrorY;
    if (!this.peaceTrack) {
      this.peaceTrack = { startMs: nowMs, pts: [{ ms: nowMs, x, y }], path: 0, dirX: 0, dirY: 0, reversed: false };
      this.debug.peaceReason = 'wave-more';
      this.debug.peaceRange = 0;
      return;
    }
    const tr = this.peaceTrack;
    const prev = tr.pts[tr.pts.length - 1];
    const dx = x - prev.x;
    const dy = y - prev.y;
    tr.path += Math.hypot(dx, dy);
    const stepDir = (d) => (d > 0.004 ? 1 : d < -0.004 ? -1 : 0);
    const ndx = stepDir(dx);
    const ndy = stepDir(dy);
    if (ndx !== 0) { if (tr.dirX !== 0 && ndx !== tr.dirX) tr.reversed = true; tr.dirX = ndx; }
    if (ndy !== 0) { if (tr.dirY !== 0 && ndy !== tr.dirY) tr.reversed = true; tr.dirY = ndy; }
    tr.pts.push({ ms: nowMs, x, y });
    while (tr.pts.length > 1 && nowMs - tr.pts[0].ms > 1400) tr.pts.shift();
    if (nowMs - tr.startMs > 2600) {
      this.peaceTrack = { startMs: nowMs, pts: [{ ms: nowMs, x, y }], path: 0, dirX: 0, dirY: 0, reversed: false };
      this.debug.peaceReason = 'wave-more';
      this.debug.peaceRange = 0;
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of tr.pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const range = Math.max(maxX - minX, maxY - minY);
    this.debug.peaceRange = +range.toFixed(3);
    if (range >= 0.035 && (tr.reversed || tr.path >= 0.07)) {
      this.routesVisible = !this.routesVisible;
      this.routesToggleCount++;
      this.peaceCooldownUntilMs = nowMs + CONFIG.gesture.toggleCooldownMs;
      this.debug.routesVisible = this.routesVisible;
      this.debug.peaceReason = 'toggled';
      this.peaceArmed = false;
      this.peaceTrack = null;
    } else {
      this.debug.peaceReason = range < 0.035 ? 'wave-more' : 'wave-back';
    }
  }

  /**
   * V2.0 捏合开关昼夜（真机放宽）：指尖距改用原始 landmarks 直接算
   * （拇指尖4-食指尖8 / 掌宽5-17，宽高比校正），不再依赖拇/食 trusted
   * 与 fingers 的 smoothP（真机捏合时两指贴一起常失信/比值不更新，
   * 是捏合没反应的共同嫌疑）。阈值进 <=0.45（原 0.34）、松开 >0.58
   * 重新武装；食指弯曲不再一票否决（照片式捏合食指本就弯着），
   * 改用食指 E>=0.42 防握拳（握拳食指 E≈0.48 以下且指尖贴掌，
   * 再叠加张掌/✌️ 排除）。只在未抓取时生效；保持不重复。
   * debug.pinchRatio/pinchReason 供诊断面板。
   */
  _updatePinchToggle(nowMs, snap, pose, landmarks) {
    const cfg = CONFIG.gesture;
    let ratio = NaN;
    if (landmarks && landmarks.length >= 21) {
      const aspect = (this.inputWidth || 640) / Math.max(1, this.inputHeight || 480);
      const d = (a, b) => Math.hypot((landmarks[a].x - landmarks[b].x) * aspect, landmarks[a].y - landmarks[b].y);
      const palmW = d(5, 17);
      if (palmW > 1e-4) ratio = d(4, 8) / palmW;
    }
    if (!Number.isFinite(ratio)) ratio = snap?.pinchRatio;
    const ratioValid = Number.isFinite(ratio);
    const indexE = snap?.fingers?.index?.smoothE;
    const indexTucked = Number.isFinite(indexE) && indexE < 0.42;
    const isPinch =
      ratioValid && ratio <= cfg.pinchToggleEnter && !pose.isOpen && !this.peacePose && !indexTucked;
    this.pinchPose = isPinch;
    this.debug.pinchPose = isPinch;
    this.debug.pinchRatio = ratioValid ? +ratio.toFixed(3) : -1;

    if (ratioValid && ratio > cfg.pinchToggleExit) {
      this.pinchReleaseStreak++;
      if (this.pinchReleaseStreak >= 2) this.pinchArmed = true;
    } else if (isPinch) {
      this.pinchReleaseStreak = 0;
    }

    if (!isPinch) {
      this.pinchStreak = 0;
      this.debug.pinchReason = !ratioValid ? 'no-ratio'
        : pose.isOpen ? 'open-palm'
        : this.peacePose ? 'peace'
        : indexTucked ? 'index-tucked'
        : 'tips-apart';
      return;
    }
    this.pinchStreak++;
    const eligible =
      this.state !== 'GRABBED' &&
      this.state !== 'FROZEN_HOLD' &&
      this.controller.activeSource !== 'pointer';
    if (!eligible) {
      if (this.state === 'GRABBED' || this.state === 'FROZEN_HOLD') this.pinchArmed = false;
      this.debug.pinchReason = 'grabbed';
      return;
    }
    if (!this.pinchArmed) { if (this.debug.pinchReason !== 'toggled') this.debug.pinchReason = 'not-released'; return; }
    if (this.pinchStreak < 2) { this.debug.pinchReason = 'confirming'; return; }
    if (nowMs < this.pinchCooldownUntilMs) {
      this.pinchArmed = false;
      this.debug.pinchReason = 'cooldown';
      return;
    }
    this.dayNightOn = !this.dayNightOn;
    this.dayNightToggleCount++;
    this.pinchCooldownUntilMs = nowMs + cfg.toggleCooldownMs;
    this.debug.dayNightOn = this.dayNightOn;
    this.debug.pinchReason = 'toggled';
    this.pinchArmed = false;
  }

  _handleUngrabbedState(nowMs, snap, filtPalm, filtAbsScale, tSec, pose) {
    const cfg = CONFIG.gesture;
    const distCm = Math.round(cfg.distEstK / Math.max(0.04, filtAbsScale));

    // V1.5：距离只做提示，绝不拦截抓取。真机 scale 可能因宽高比/裁切系统性偏移，
    // 旧版锚定距离窗（<=0.25 且掌点可信 >=4）会把正常张掌整段挡在门外。
    const tooClose = filtAbsScale >= cfg.zoneWarnMax;
    const tooFar = filtAbsScale < cfg.minPalmScale;
    this.rangeZone = tooClose ? 'NEAR_PROTECT' : tooFar ? 'TOO_FAR' : 'ANCHOR_GUIDE';
    if (tooClose) {
      this.nearEvidenceUntilMs = nowMs + cfg.nearReasonMemoryMs;
      this._triggerBanner(nowMs, 'strong', '手太近了，往后一点');
      this.hintText = '手太近了，往后一点';
      this.anchorGuideInfo = {
        ready: true, distCm, scale: filtAbsScale,
        label: '手太近 · 张掌抓住地球，往后一点更稳',
      };
    } else if (tooFar) {
      this.hintText = '靠近一点';
      this.anchorGuideInfo = {
        ready: true, distCm, scale: filtAbsScale,
        label: '太远 · 张掌抓住地球，靠近一点更稳',
      };
    } else {
      const ideal = filtAbsScale >= cfg.anchorReadyMin && filtAbsScale <= cfg.anchorReadyMax;
      this.hintText = '';
      this.anchorGuideInfo = {
        ready: true,
        ideal,
        distCm,
        scale: filtAbsScale,
        label: ideal ? `距离合适 (~${distCm}cm) · 张掌抓住地球` : `约 ${distCm}cm · 张掌抓住地球`,
      };
    }

    this.debug.distCm = distCm;
    this.debug.activeSource = this.controller.activeSource || 'none';
    if (!pose.isOpen) {
      this.debug.noGrabReason = `not-open ext=${pose.ext} longExt=${snap.longExtendedCount ?? 0}`;
    } else if (this.openStreak < (cfg.enterOpenFrames ?? 2)) {
      this.debug.noGrabReason = `openStreak=${this.openStreak}/${cfg.enterOpenFrames ?? 2}`;
    } else if (this.controller.activeSource === 'pointer') {
      this.debug.noGrabReason = 'pointer-active';
    } else {
      this.debug.noGrabReason = '';
    }

    // V1 抓取：张掌连续 enterOpenFrames 帧就抓（半握只扣一格不重置，防临界抖动卡死）
    if (
      pose.isOpen &&
      this.openStreak >= (cfg.enterOpenFrames ?? 2) &&
      this.controller.activeSource !== 'pointer'
    ) {
      const ok = this._anchorAtCurrentViewV11(filtPalm, filtAbsScale, snap.scaleDistances, nowMs, tSec);
      if (ok) {
        this.debug.noGrabReason = '';
        this.state = 'GRABBED';
        if (!tooClose) this.hintText = '';
        return;
      }
      this.debug.noGrabReason = this.debug.anchorFailReason || 'anchor-false';
    }
    this.state = pose.isFist && this.fistStreak >= 2 ? 'FIST' : 'IDLE_HAND';
  }

  _updatePoseStreaks(pose) {
    if (pose.isOpen) {
      this.openStreak++;
      this.fistStreak = 0;
      this.notOpenStreak = 0;
    } else if (pose.isFist) {
      this.fistStreak++;
      this.notOpenStreak++;
      this.openStreak = 0;
    } else {
      // 半握：保持当前状态且计数不衰减（V1 滞回；张掌/半握临界交替也能累积抓取）
    }
  }

  _anchorAtCurrentViewV11(filtPalm, filtAbsScale, scaleDistances, nowMs, tSec) {
    const snapPose = this.controller.beginGestureHold();
    if (!snapPose) {
      this.debug.anchorFailReason = 'beginGestureHold=false';
      return false;
    }
    this.debug.anchorFailReason = '';

    const zX = mapActiveZone(filtPalm.x);
    const zY = mapActiveZone(filtPalm.y);

    this.logScaleFilter.reset();
    this.logScaleFilter.filter(0, tSec);

    this.anchor = {
      zoneX: zX,
      zoneY: zY,
      scale: filtAbsScale,
      scaleDistances: scaleDistances ? [...scaleDistances] : null,
      lon: snapPose.lon,
      lat: snapPose.lat,
      zoom: snapPose.zoom,
      startMs: nowMs,
      overrideToken: snapPose.overrideToken,
    };

    this.accumLon = snapPose.lon;
    this.accumLat = snapPose.lat;
    this.accumLogZoom = Math.log(snapPose.zoom);
    this.zoomStatusUntilMs = 0;

    // 初始化二维位移滞回锁在当前锚定掌心
    this.rotLock = {
      locked: true,
      refX: zX,
      refY: zY,
      prevCommitX: zX,
      prevCommitY: zY,
      recentPts: [{ ms: nowMs, x: zX, y: zY }],
    };

    this.scaleLock = {
      locked: true,
      ref: 0,
      prevCommit: 0,
      recentPts: [{ ms: nowMs, v: 0 }],
    };
    this.compLogScale = 0;
    this.suppressedScaleOffset = 0;
    this.boundaryClampOffset = 0;
    this.wasSuppressedByPan = false;
    this.scaleCapHit = false;

    this.emaPalmSpeed = 0;
    this.emaScaleSpeed = 0;
    this.crossEvidence = { mode: 'none', ms: 0 };
    this.rotGain = 1.0;
    this.zoomGain = 1.0;
    this.prevRawPalmX = filtPalm.x;
    this.prevRawPalmY = filtPalm.y;
    this.prevDriveZX = zX;
    this.prevDriveZY = zY;
    this.prevRawLogS = 0;
    this.prevFiltLogS = 0;
    this.prevDriveLogS = 0;
    return true;
  }

  _driveGrabbedV11({ nowMs, dtSec, tSec, snap, filtPalm, filtAbsScale, inNearProtect }) {
    if (!this.anchor) return;
    const cfg = CONFIG.gesture;

    const zoneX = mapActiveZone(filtPalm.x);
    const zoneY = mapActiveZone(filtPalm.y);

    // 1. 尺度比取 ln 走 One Euro 滤波。五距离齐全时用中位数比（稳），
    // 掌点贴边导致距离对缺失时退回绝对尺度比，绝不冻结推拉。
    const freezeZoom = false;
    const prevRawLS = this.prevRawLogS ?? 0;
    const prevFiltLS = this.prevFiltLogS ?? 0;
    let rawLogRatio = prevRawLS;
    if (!freezeZoom) {
      const medianRatio =
        snap.allScalePairsValid && this.anchor.scaleDistances?.every((d) => d !== null)
          ? computeMedianScaleRatio(snap.scaleDistances, this.anchor.scaleDistances)
          : null;
      const ratio = medianRatio ?? filtAbsScale / Math.max(0.03, this.anchor.scale);
      // 有效 scale 封顶 min(anchor * 1.45, 0.30)；锚定 scale 本身已 >0.30（真机偏移）
      // 时只按相对倍数封顶，避免一抓就被判「已推到最近」冻住推拉。
      const maxEffScale =
        this.anchor.scale >= cfg.effectiveScaleAbsCap
          ? this.anchor.scale * cfg.effectiveScaleRatioCap
          : Math.min(this.anchor.scale * cfg.effectiveScaleRatioCap, cfg.effectiveScaleAbsCap);
      const maxRatio = Math.max(1.0, maxEffScale / Math.max(0.03, this.anchor.scale));
      if (ratio >= maxRatio) {
        this.scaleCapHit = true;
        rawLogRatio = Math.log(maxRatio);
        this._triggerBanner(nowMs, 'strong', '已推到最近，握拳后移回重抓可继续');
      } else {
        this.scaleCapHit = false;
        rawLogRatio = Math.log(Math.max(0.25, ratio));
      }
    }
    const filtLogRatio = freezeZoom
      ? prevFiltLS
      : this.logScaleFilter.filter(rawLogRatio, tSec);
    this.prevRawLogS = rawLogRatio;
    this.prevFiltLogS = filtLogRatio;

    // 2. 速度估计与防串轴（EMA τ60ms，证据 ~40ms，降 τ40ms / 恢复 τ100ms）
    const prevRawPX = this.prevRawPalmX ?? snap.palmMirrorX;
    const prevRawPY = this.prevRawPalmY ?? snap.palmMirrorY;
    this.prevRawPalmX = snap.palmMirrorX;
    this.prevRawPalmY = snap.palmMirrorY;

    const prevZX = this.prevDriveZX ?? zoneX;
    const prevZY = this.prevDriveZY ?? zoneY;
    this.prevDriveZX = zoneX;
    this.prevDriveZY = zoneY;
    this.prevDriveLogS = filtLogRatio;

    const safeDt = Math.max(0.004, dtSec);
    const instRawPalmSpeed = Math.hypot(snap.palmMirrorX - prevRawPX, snap.palmMirrorY - prevRawPY) / safeDt;
    const instPalmSpeed = Math.hypot(zoneX - prevZX, zoneY - prevZY) / safeDt;
    const instRawScaleSpeed = freezeZoom ? 0 : Math.abs(rawLogRatio - prevRawLS) / safeDt;
    const instScaleSpeed = freezeZoom ? 0 : Math.abs(filtLogRatio - prevFiltLS) / safeDt;

    const ca = cfg.crossAxis;
    const alphaVel = 1 - Math.exp(-(dtSec * 1000) / ca.velTauMs);
    this.emaPalmSpeed += alphaVel * (instPalmSpeed - this.emaPalmSpeed);
    this.emaScaleSpeed += alphaVel * (instScaleSpeed - this.emaScaleSpeed);

    let wantMode = 'none';
    const scaleStrong = this.emaScaleSpeed >= ca.scaleVelSuppressThresh;
    const palmStrong = this.emaPalmSpeed >= ca.palmVelSuppressThresh;
    if (scaleStrong && palmStrong) {
      wantMode = 'none'; // 两轴都强时解除抑制，保留复合动作 >=85%
    } else if (scaleStrong && this.emaPalmSpeed <= ca.palmVelQuietThresh) {
      wantMode = 'scale_dom';
    } else if (palmStrong && this.emaScaleSpeed <= ca.scaleVelQuietThresh) {
      wantMode = 'palm_dom';
    }

    if (wantMode !== 'none') {
      if (this.crossEvidence.mode === wantMode) {
        this.crossEvidence.ms += dtSec * 1000;
      } else {
        this.crossEvidence = { mode: wantMode, ms: dtSec * 1000 };
      }
    } else {
      this.crossEvidence = { mode: 'none', ms: 0 };
    }

    const activeMode = this.crossEvidence.ms >= ca.evidenceMs ? this.crossEvidence.mode : 'none';
    const targetRotGain = activeMode === 'scale_dom' ? ca.rotSuppressedGain : 1.0;
    const targetZoomGain = activeMode === 'palm_dom' ? ca.zoomSuppressedGain : 1.0;

    const alphaDown = 1 - Math.exp(-(dtSec * 1000) / ca.downTauMs);
    const alphaUp = 1 - Math.exp(-(dtSec * 1000) / ca.recoverTauMs);
    this.rotGain += (targetRotGain - this.rotGain) * (targetRotGain < this.rotGain ? alphaDown : alphaUp);
    this.zoomGain += (targetZoomGain - this.zoomGain) * (targetZoomGain < this.zoomGain ? alphaDown : alphaUp);

    if (activeMode === 'palm_dom') {
      this.wasSuppressedByPan = true;
    } else if (scaleStrong || (this.zoomGain >= 0.998 && instScaleSpeed < 0.003)) {
      this.wasSuppressedByPan = false;
    }

    // 3. 旋转二维位移滞回死区（启动半径和重锁阈值见 config）
    const rh = cfg.rotHysteresis;
    // 画幅单位转 activeZone 单位 (zone = u / activeZoneRatio)
    const startRadZone = rh.startRadius / cfg.activeZoneRatio;
    const relockDiamZone = rh.relockDiameter / cfg.activeZoneRatio;
    const relockSpeedZone = rh.relockSpeed / cfg.activeZoneRatio;

    this.rotLock.recentPts.push({ ms: nowMs, x: zoneX, y: zoneY });
    while (
      this.rotLock.recentPts.length > 1 &&
      nowMs - this.rotLock.recentPts[0].ms > rh.relockWindowMs
    ) {
      this.rotLock.recentPts.shift();
    }

    let effDx = 0;
    let effDy = 0;
    if (this.rotLock.locked) {
      const dxRef = zoneX - this.rotLock.refX;
      const dyRef = zoneY - this.rotLock.refY;
      const distRef = Math.hypot(dxRef, dyRef);
      if (distRef > startRadZone) {
        this.rotLock.locked = false;
        const excessRatio = (distRef - startRadZone) / distRef;
        effDx = dxRef * excessRatio;
        effDy = dyRef * excessRatio;
        this.rotLock.prevCommitX = zoneX;
        this.rotLock.prevCommitY = zoneY;
      }
    } else {
      effDx = zoneX - this.rotLock.prevCommitX;
      effDy = zoneY - this.rotLock.prevCommitY;
      this.rotLock.prevCommitX = zoneX;
      this.rotLock.prevCommitY = zoneY;

      // 检查 100ms 窗口内是否静止可重锁
      if (this.rotLock.recentPts.length >= 2 && instPalmSpeed < relockSpeedZone) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const p of this.rotLock.recentPts) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        if (Math.hypot(maxX - minX, maxY - minY) <= relockDiamZone) {
          this.rotLock.locked = true;
          this.rotLock.refX = zoneX;
          this.rotLock.refY = zoneY;
        }
      }
    }

    // 可选旋转短前瞻实验 (?predict=1 默认关)
    let predLonOffset = 0;
    let predLatOffset = 0;
    if (cfg.flags.predictRot && !this.rotLock.locked && instPalmSpeed > relockSpeedZone * 1.5) {
      const hSec = cfg.flags.predictHorizonMs * 0.001;
      const maxZonePred = cfg.flags.predictMaxNorm / cfg.activeZoneRatio;
      const vx = effDx / Math.max(0.008, dtSec);
      const vy = effDy / Math.max(0.008, dtSec);
      const px = Math.max(-maxZonePred, Math.min(maxZonePred, vx * hSec));
      const py = Math.max(-maxZonePred, Math.min(maxZonePred, vy * hSec));
      const zSens = 1 / Math.pow(Math.max(1.0, Math.exp(this.accumLogZoom)), 0.78);
      predLonOffset = -px * cfg.yawSpanDegAt1x * zSens;
      predLatOffset = py * cfg.pitchSpanDegAt1x * zSens;
    }

    const ramp = cfg.rampInMs > 0
      ? Math.min(1.0, Math.max(0.0, (nowMs - this.anchor.startMs) / cfg.rampInMs))
      : 1.0;

    // 旋转不看掌点可信度（V1.5：掌点贴边也不能让地球没反应）
    {
      const zoomSensitivity = 1 / Math.pow(Math.max(1.0, Math.exp(this.accumLogZoom)), 0.78);
      const dLon = -effDx * cfg.yawSpanDegAt1x * zoomSensitivity * ramp * this.rotGain;
      const dLat = effDy * cfg.pitchSpanDegAt1x * zoomSensitivity * ramp * this.rotGain;
      this.accumLon += dLon;
      this.accumLat = Math.max(
        -CONFIG.camera.maxLatDeg,
        Math.min(CONFIG.camera.maxLatDeg, this.accumLat + dLat)
      );
    }

    // 4. 防串轴纯增量扣除 + 缩放对数位置滞回锁 (±0.015)：
    // 先把每帧被 (1 - zoomGain) 压掉的尺度增量永久并入 suppressedScaleOffset，再进纯增量滞回锁，停手恢复期零补回！
    if (!freezeZoom) {
      const stepDeltaLogS = filtLogRatio - prevFiltLS;

      // 若刚经历平移主导压制且手掌与原始尺度均已停住，滤波器残余尾巴属于平移期寄生漂移，一并归入偏移量，确保恢复期补回严格为 0
      const isPostPanFilterTail =
        this.wasSuppressedByPan &&
        instRawPalmSpeed < 0.015 &&
        instRawScaleSpeed < 0.015;
      const effZoomGain = isPostPanFilterTail ? 0.0 : this.zoomGain;

      const suppressedStep = stepDeltaLogS * (1.0 - effZoomGain);
      this.suppressedScaleOffset += suppressedStep;
      this.compLogScale += stepDeltaLogS - suppressedStep;

      const h = cfg.scaleLogHysteresis;
      this.scaleLock.recentPts.push({ ms: nowMs, v: this.compLogScale });
      while (
        this.scaleLock.recentPts.length > 1 &&
        nowMs - this.scaleLock.recentPts[0].ms > 100
      ) {
        this.scaleLock.recentPts.shift();
      }

      let deltaHystLog = 0;
      if (this.scaleLock.locked) {
        const diff = this.compLogScale - this.scaleLock.ref;
        if (Math.abs(diff) > h) {
          this.scaleLock.locked = false;
          const sign = diff >= 0 ? 1 : -1;
          deltaHystLog = diff - sign * h;
          this.scaleLock.prevCommit = this.compLogScale;
        }
      } else {
        deltaHystLog = this.compLogScale - this.scaleLock.prevCommit;
        this.scaleLock.prevCommit = this.compLogScale;

        // 停稳后原地重锁参考点（deltaHystLog=0，绝不产生任何位置跳变）
        if (
          this.scaleLock.recentPts.length >= 2 &&
          instScaleSpeed < 0.015 &&
          instRawScaleSpeed < 0.015
        ) {
          let minV = Infinity;
          let maxV = -Infinity;
          for (const p of this.scaleLock.recentPts) {
            if (p.v < minV) minV = p.v;
            if (p.v > maxV) maxV = p.v;
          }
          if (maxV - minV <= 0.0015) {
            this.scaleLock.locked = true;
            this.scaleLock.ref = this.compLogScale;
          }
        }
      }

      const effectiveDeltaLogZoom = deltaHystLog * cfg.scaleZoomGain * ramp;
      const unclampedNext = this.accumLogZoom + effectiveDeltaLogZoom;
      const maxLogZ = Math.log(CONFIG.camera.maxZoom);
      const minLogZ = Math.log(CONFIG.camera.gestureMinZoom);
      const clampedNext = Math.max(minLogZ, Math.min(maxLogZ, unclampedNext));
      this._noteZoomMotion(clampedNext, nowMs);
      // 增量夹紧天然在触顶/触底反向时立即响应，不积攒死行程；同步记录边界夹紧偏移量
      if (clampedNext !== unclampedNext) {
        this.boundaryClampOffset += (unclampedNext - clampedNext) / Math.max(1e-3, cfg.scaleZoomGain);
      }
      this.accumLogZoom = clampedNext;
    }

    this.controller.setGestureTarget({
      lon: this.accumLon + predLonOffset,
      lat: this.accumLat + predLatOffset,
      zoom: Math.exp(this.accumLogZoom),
      dtSec,
      nowMs,
    });
  }

  _handleMissingOrInvalidFrame(nowMs) {
    const cfg = CONFIG.gesture;
    if (this.emptyFrameSinceMs === null) this.emptyFrameSinceMs = nowMs;
    const emptyDur = nowMs - this.emptyFrameSinceMs;
    const hasNearMemory = nowMs <= this.nearEvidenceUntilMs || this._inferNearLoss(nowMs);
    if (hasNearMemory && emptyDur >= cfg.nearEmptyTriggerMs) {
      this.nearEvidenceUntilMs = Math.max(this.nearEvidenceUntilMs, nowMs + cfg.nearReasonMemoryMs);
      this._triggerBanner(nowMs, 'strong', '试着把手往后一点');
    }

    if (this.state === 'GRABBED' || this.state === 'FROZEN_HOLD') {
      this._enterOrStepFreezeHold(nowMs, { lost: true });
      return;
    }

    // 非抓握态超时回到 NO_HAND
    if (this.state !== 'NO_HAND' && nowMs - this.lastSeenMs >= cfg.normalHoldWindowMs) {
      this.state = 'NO_HAND';
      this.openStreak = 0;
      this.fistStreak = 0;
      this.notOpenStreak = 0;
      this.hintText = '';
    }
    this._updateBannerHysteresis(nowMs, 0, false);
  }

  _enterOrStepFreezeHold(nowMs, { lost = false } = {}) {
    const cfg = CONFIG.gesture;
    if (this.state !== 'FROZEN_HOLD' || !this.freezeHold) {
      const hasNear = nowMs <= this.nearEvidenceUntilMs || this._inferNearLoss(nowMs);
      const releaseWithInertia = lost && !hasNear;
      this.controller.freezeGestureAtCurrentPose({ preserveReleaseVelocity: releaseWithInertia });
      this.state = 'FROZEN_HOLD';
      this.freezeHold = {
        startMs: nowMs,
        windowMs: hasNear ? cfg.nearHoldWindowMs : cfg.normalHoldWindowMs,
        releaseWithInertia,
        recoverFrames: 0,
      };
      return;
    }

    const effWindow = this.freezeHold.windowMs + (this.freezeHold.recoverFrames > 0 ? 90 : 0);
    if (nowMs - this.freezeHold.startMs >= effWindow) {
      this.controller.endGestureHold({
        withInertia: lost && this.freezeHold.releaseWithInertia,
        nowMs,
        lostAtMs: this.freezeHold.startMs,
      });
      this.freezeHold = null;
      this.anchor = null;
      this.state = 'NO_HAND';
      this.openStreak = 0;
      this.fistStreak = 0;
      this.notOpenStreak = 0;
      this.hintText = '';
    }
  }

  _stepFreezeRecovery(nowMs, snap, tSec, pose = this.poseClass) {
    const cfg = CONFIG.gesture;
    if (!this.freezeHold) return;

    const effWindow = this.freezeHold.windowMs + (this.freezeHold.recoverFrames > 0 ? 90 : 0);
    if (nowMs - this.freezeHold.startMs >= effWindow) {
      this.controller.endGestureHold({ withInertia: false });
      this.freezeHold = null;
      this.anchor = null;
      this.state = 'IDLE_HAND';
      return;
    }

    const validForRecover =
      pose?.isOpen || (pose?.ext ?? 0) >= 2 || snap.longExtendedCount >= 2;

    if (!validForRecover) {
      this.freezeHold.recoverFrames = 0;
      return;
    }

    // 检查与最后可信掌心位置及尺度比的一致性
    let posOk = true;
    let scaleOk = true;
    if (this.lastTrustedPalm) {
      const dx = snap.palmMirrorX - this.lastTrustedPalm.x;
      const dy = snap.palmMirrorY - this.lastTrustedPalm.y;
      const distNorm = Math.hypot(dx, dy);
      const shortLost = nowMs - this.freezeHold.startMs <= 180;
      const maxAllowed = shortLost
        ? Math.max(cfg.shortLostJumpMax, cfg.recoverMaxDistShortSide)
        : cfg.recoverMaxDistShortSide;
      posOk = distNorm <= maxAllowed;

      const sRatio = snap.legacyCompatibleScale / Math.max(0.03, this.lastTrustedPalm.scale);
      scaleOk = sRatio >= cfg.recoverScaleRatioMin && sRatio <= cfg.recoverScaleRatioMax;
    }

    if (!posOk || !scaleOk) {
      this.freezeHold.recoverFrames = 0;
      return;
    }

    this.freezeHold.recoverFrames++;
    if (this.freezeHold.recoverFrames >= cfg.recoverNeedFrames) {
      // 连续 3 有效帧验证通过：重置滤波器到当前新掌心/尺度，原地重锚，首帧增量为 0，跳过 ramp！
      this.palmFilter2D.reset();
      this.absScaleFilter.reset();
      const fp = this.palmFilter2D.filter(snap.palmMirrorX, snap.palmMirrorY, tSec);
      const fs = this.absScaleFilter.filter(snap.legacyCompatibleScale, tSec);
      this.palmPos = fp;
      this.palmScale = fs;

      const ok = this._anchorAtCurrentViewV11(fp, fs, snap.scaleDistances, nowMs, tSec);
      this.freezeHold = null;
      this.state = ok ? 'GRABBED' : 'IDLE_HAND';
      this.lastTrustedPalm = {
        x: snap.palmMirrorX,
        y: snap.palmMirrorY,
        scale: snap.legacyCompatibleScale,
        scaleDistances: snap.scaleDistances,
        ms: nowMs,
      };
    }
  }

  _recordScaleEvidence(nowMs, rawScale, tipNearEdgeCount, isFist) {
    const cfg = CONFIG.gesture;
    const cutoff = nowMs - 400;
    while (this.scaleHistory.length > 0 && this.scaleHistory[0].ms < cutoff) {
      this.scaleHistory.shift();
    }
    // 握拳态不记录近距推进证据，确保主动握拳 0 误报
    if (isFist) return;

    this.scaleHistory.push({
      ms: nowMs,
      scale: rawScale,
      tipNearEdge: tipNearEdgeCount > 0,
    });

    if (rawScale >= cfg.nearInferScaleHigh) {
      this.nearEvidenceUntilMs = nowMs + cfg.nearReasonMemoryMs;
    } else if (rawScale >= cfg.nearInferScaleMid && tipNearEdgeCount > 0) {
      // 检查 200ms 内是否增长 >= 10%
      const lookStart = nowMs - cfg.nearInferGrowthWindowMs;
      for (let i = 0; i < this.scaleHistory.length; i++) {
        const item = this.scaleHistory[i];
        if (item.ms >= lookStart) {
          if (rawScale / Math.max(0.03, item.scale) >= 1 + cfg.nearInferGrowthRatio) {
            this.nearEvidenceUntilMs = nowMs + cfg.nearReasonMemoryMs;
          }
          break;
        }
      }
    }
  }

  _inferNearLoss(nowMs) {
    const cfg = CONFIG.gesture;
    const lookback = nowMs - cfg.nearInferLookbackMs;
    let maxRecentScale = 0;
    let minWindowScale = Infinity;
    let anyTipEdge = false;
    for (const item of this.scaleHistory) {
      if (item.ms >= lookback) {
        if (item.scale > maxRecentScale) maxRecentScale = item.scale;
        if (item.ms >= nowMs - cfg.nearInferGrowthWindowMs && item.scale < minWindowScale) {
          minWindowScale = item.scale;
        }
        if (item.tipNearEdge) anyTipEdge = true;
      }
    }
    if (maxRecentScale >= cfg.nearInferScaleHigh) return true;
    if (
      maxRecentScale >= cfg.nearInferScaleMid &&
      anyTipEdge &&
      minWindowScale < Infinity &&
      maxRecentScale / Math.max(0.03, minWindowScale) >= 1 + cfg.nearInferGrowthRatio
    ) {
      return true;
    }
    return false;
  }

  _triggerBanner(nowMs, level, text) {
    this.banner.active = true;
    this.banner.level = level;
    this.banner.text = text;
    if (!this.banner.shownAtMs) {
      this.banner.shownAtMs = nowMs;
    }
    this.banner.belowClearSinceMs = null;
  }

  _updateBannerHysteresis(nowMs, currentScale, stillNear) {
    if (!this.banner.active) return;
    const cfg = CONFIG.gesture;
    if (nowMs - this.banner.shownAtMs < cfg.promptMinShowMs) return;
    if (stillNear) {
      this.banner.belowClearSinceMs = null;
      return;
    }

    // 若已重获手部且 scale < 0.23 持续满 200ms，或者无手已超过记忆期 1.2s，平滑清除横幅
    if (this.landmarks && currentScale > 0 && currentScale < cfg.promptClearScale) {
      if (this.banner.belowClearSinceMs === null) {
        this.banner.belowClearSinceMs = nowMs;
      } else if (nowMs - this.banner.belowClearSinceMs >= cfg.promptClearHoldMs) {
        this.banner = { active: false, level: 'none', text: '', shownAtMs: 0, belowClearSinceMs: null };
      }
    } else if (!this.landmarks && nowMs > this.nearEvidenceUntilMs) {
      this.banner = { active: false, level: 'none', text: '', shownAtMs: 0, belowClearSinceMs: null };
    } else {
      this.banner.belowClearSinceMs = null;
    }
  }

  _confirmPose(type, needMs, nowMs) {
    if (this.poseTimer.type !== type) {
      this.poseTimer = { type, startMs: nowMs, frames: 1 };
      return false;
    }
    this.poseTimer.frames++;
    return (
      this.poseTimer.frames >= CONFIG.gesture.minConfirmFrames &&
      nowMs - this.poseTimer.startMs >= needMs
    );
  }

  _resetPoseTimerIfNot(keepType) {
    if (this.poseTimer.type !== keepType) {
      this.poseTimer = { type: null, startMs: 0, frames: 0 };
    }
  }

  tickTimeoutCheck(nowMs) {
    if (!this.enabled) return;
    if (CONFIG.gesture.useV1LegacyMode) {
      if (this.state !== 'NO_HAND' && nowMs - this.lastSeenMs >= CONFIG.gesture.lostHandTimeoutMs + 40) {
        if (this.state === 'GRABBED') {
          this.controller.endGestureHold({ nowMs });
        }
        this.resetAll();
      }
      return;
    }

    // V1.6：真机推理帧间隔可达 100ms+，旧版 95ms 无帧即冻结会让抓取在
    // 两帧之间被打回冻结、恢复又要求 180ms 内 3 帧，永久卡死（骨架动、地球不动）。
    // 无帧冻结门槛放宽到 400ms（V1 丢手超时 220ms 量级，且只在真没帧时触发）。
    if (this.landmarks && nowMs - this.lastSeenMs >= 400) {
      this.onDetectionResult(null, nowMs);
    } else if (this.state === 'FROZEN_HOLD') {
      if (this.emptyFrameSinceMs !== null) this._handleMissingOrInvalidFrame(nowMs);
      else this._enterOrStepFreezeHold(nowMs);
    } else if (this.banner.active) {
      this._updateBannerHysteresis(nowMs, this.landmarks ? this.palmScale : 0, false);
    }
  }

  /**
   * ?preset=v1 一键回滚旧版行为，用于同机 A/B 验收对比
   */
  _onLegacyV1Result(landmarks, timestampMs) {
    if (!landmarks || landmarks.length < 21) {
      this.landmarks = null;
      if (this.state !== 'NO_HAND' && timestampMs - this.lastSeenMs >= CONFIG.gesture.lostHandTimeoutMs) {
        if (this.state === 'GRABBED') {
          this.controller.endGestureHold({ nowMs: timestampMs });
        }
        this.resetAll();
      }
      return;
    }

    const tSec = timestampMs * 0.001;
    const dtDetSec =
      this.lastSeenMs > 0 ? Math.max(0.005, Math.min(0.25, (timestampMs - this.lastSeenMs) * 0.001)) : 1 / 30;
    this.lastSeenMs = timestampMs;
    this.landmarks = landmarks;

    const raw = extractPalmMetrics(landmarks);
    const fp = this.palmFilter2D.filter(raw.x, raw.y, tSec);
    const fs = this.absScaleFilter.filter(raw.scale, tSec);
    this.palmPos = fp;
    this.palmScale = fs;

    if (fs < CONFIG.gesture.minPalmScale || fs > CONFIG.gesture.maxPalmScale) {
      if (this.state === 'GRABBED') this.controller.endGestureHold({ withInertia: false });
      this.state = fs < CONFIG.gesture.minPalmScale ? 'TOO_FAR' : 'TOO_CLOSE';
      this.hintText = fs < CONFIG.gesture.minPalmScale ? '靠近一点' : '远一点';
      this.openStreak = 0;
      return;
    }
    this.hintText = '';

    const ext = countExtendedFingers(landmarks);
    this.extendedCount = ext;
    if (ext >= 3) {
      this.openStreak++;
      this.fistStreak = 0;
      this.notOpenStreak = 0;
    } else if (ext <= 1) {
      this.fistStreak++;
      this.notOpenStreak++;
      this.openStreak = 0;
    } else {
      this.openStreak = 0;
      this.fistStreak = 0;
    }

    if (this.state !== 'GRABBED') {
      if (this.openStreak >= CONFIG.gesture.enterOpenCount && this.controller.activeSource !== 'pointer') {
        const snap = this.controller.beginGestureHold();
        if (snap) {
          this.anchor = {
            zoneX: mapActiveZone(fp.x),
            zoneY: mapActiveZone(fp.y),
            scale: fs,
            lon: snap.lon,
            lat: snap.lat,
            zoom: snap.zoom,
            startMs: timestampMs,
            overrideToken: snap.overrideToken,
          };
          this.accumLon = snap.lon;
          this.accumLat = snap.lat;
          this.accumLogZoom = Math.log(snap.zoom);
          this.prevDriveZX = this.anchor.zoneX;
          this.prevDriveZY = this.anchor.zoneY;
          this.prevDriveLogS = 0;
          this.state = 'GRABBED';
        }
      } else {
        this.state = ext <= 1 ? 'FIST' : 'IDLE_HAND';
      }
      return;
    }

    if (this.fistStreak >= CONFIG.gesture.exitFistCount || this.notOpenStreak >= CONFIG.gesture.exitGeneralCount) {
      this.controller.endGestureHold({ nowMs: timestampMs });
      this.state = ext <= 1 ? 'FIST' : 'IDLE_HAND';
      this.anchor = null;
      return;
    }

    const zoneX = mapActiveZone(fp.x);
    const zoneY = mapActiveZone(fp.y);
    const relLogScale = Math.log(Math.max(1e-4, fs / this.anchor.scale));
    const ramp = Math.min(1.0, Math.max(0.0, (timestampMs - this.anchor.startMs) / 250));
    const dZX = zoneX - (this.prevDriveZX ?? zoneX);
    const dZY = zoneY - (this.prevDriveZY ?? zoneY);
    this.prevDriveZX = zoneX;
    this.prevDriveZY = zoneY;

    const frameDz = CONFIG.gesture.palmDeadzoneNorm * 0.45;
    const effDx = Math.abs(dZX) < frameDz ? 0 : dZX;
    const effDy = Math.abs(dZY) < frameDz ? 0 : dZY;
    const zSens = 1 / Math.pow(Math.max(1.0, Math.exp(this.accumLogZoom)), 0.78);
    this.accumLon += -effDx * CONFIG.gesture.yawSpanDegAt1x * zSens * ramp;
    this.accumLat = Math.max(-CONFIG.camera.maxLatDeg, Math.min(CONFIG.camera.maxLatDeg, this.accumLat + effDy * CONFIG.gesture.pitchSpanDegAt1x * zSens * ramp));
    const dzLog = applySoftDeadzone(relLogScale, CONFIG.gesture.scaleLogDeadzone);
    const nextLogZoom = Math.max(
      Math.log(CONFIG.camera.gestureMinZoom),
      Math.min(Math.log(CONFIG.camera.maxZoom), Math.log(this.anchor.zoom) + dzLog * 2.6 * ramp)
    );
    this._noteZoomMotion(nextLogZoom, timestampMs);
    this.accumLogZoom = nextLogZoom;
    this.controller.setGestureTarget({ lon: this.accumLon, lat: this.accumLat, zoom: Math.exp(this.accumLogZoom), dtSec: dtDetSec, nowMs: timestampMs });
  }

  _noteZoomMotion(nextLogZoom, nowMs) {
    if (Math.abs(nextLogZoom - this.accumLogZoom) >= CONFIG.gesture.scaleLogHysteresis * 0.1) {
      this.zoomStatusUntilMs = nowMs + CONFIG.gesture.zoomStatusHoldMs;
    }
  }

  getStatusKey(nowMs) {
    if (!this.enabled) return 'touch';
    if (this.controller.activeSource === 'pointer') return 'pointer';
    if (this.banner.active || (this.landmarks && (this.rangeZone === 'NEAR_PROTECT' || this.state === 'TOO_CLOSE'))) return 'near';
    if (!this.landmarks) return 'no-hand';
    if (this.state === 'FROZEN_HOLD') return 'frozen';
    if (this.peacePose) return this.state === 'GRABBED' ? 'peace-grabbed' : 'peace';
    if (this.pinchPose) return this.state === 'GRABBED' ? 'pinch-grabbed' : 'pinch';
    if (this.state === 'GRABBED') return nowMs < this.zoomStatusUntilMs ? 'zoom' : 'rotate';
    if (this.state === 'FIST') return 'fist';
    if (this.state === 'TOO_FAR') return 'far';
    return 'ready';
  }

  getStatusLabelZh() {
    if (!this.enabled) return '触控 / 鼠标';
    switch (this.state) {
      case 'GRABBED':
        if (this.peacePose) return '先握拳松开，再比 V 字晃动';
        if (this.pinchPose) return '先握拳松开，再捏合';
        if (this.rangeZone === 'NEAR_PROTECT') return '近距保护 · 往后一点';
        if (this.rangeZone === 'APPROACHING') return '张掌抓住 · 略偏近';
        return '张掌抓住';
      case 'FROZEN_HOLD':
        return '保持姿态 · 等待手恢复';
      case 'FIST':
        if (this.peacePose) return 'V 字晃一下开关航线';
        if (this.pinchPose) return '捏合开关昼夜';
        return '握拳松开';
      case 'TOO_FAR':
        return '手偏远 · 请靠近一点';
      case 'TOO_CLOSE':
        return '手太近 · 请往后一点';
      case 'IDLE_HAND':
        if (this.peacePose) return 'V 字晃一下开关航线';
        if (this.pinchPose) return this.dayNightOn ? '捏合 · 昼夜已开启' : '捏合 · 昼夜已关闭';
        if (this.fingerSnapshot?.isPinching) return '已识别捏合 · 张掌抓住地球';
        return this.anchorGuideInfo?.label || '已识别手 · 张掌抓住地球';
      default:
        return '等待手入画';
    }
  }
}
