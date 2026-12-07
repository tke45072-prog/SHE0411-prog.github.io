/**
 * 隔空手势核心处理器 V1.1 (js/input/gesture.js)
 * 完整落实 BRIEF-V1.1-FINAL 第一/二/三批核心机制：
 * - 五指身份状态机接入 + 时间制确认（张掌 >=65ms、握拳 >=50ms、半握/未知 >=120ms，均 >=2 有效帧）
 * - 近距离分区状态机（<=0.25 正常 / 0.25-0.29 轻提示 / >=0.29 近距保护封顶保旋转）
 * - 丢手/跳点首帧立即冻结保持（近距证据 600ms / 普通移出 180ms / 真握拳快放），3 帧原地重锚零跳变
 * - 近距丢手推断（250ms 内 >=0.28 或 >=0.23 增 >=10% 伴贴边 -> 空帧 ~95ms 弹大字提示，350ms 最短显示，200ms 滞回清除）
 * - 修复版二维共速 One Euro 掌心滤波 + 五距离中位数比值 ln(scale) One Euro 滤波（真实 mediaTime dt）
 * - 二维位移滞回旋转死区（0.0015 启动，100ms 窗直径 <=0.0008 且速度 <0.008 重锁）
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
    this.freezeHold = null; // { startMs, windowMs, hasNearEvidence, recoverFrames }

    // 锚点与驱动状态
    this.anchor = null;
    this.accumLon = 0;
    this.accumLat = 0;
    this.accumLogZoom = 0;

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
    this.handednessHint = '';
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
      this.landmarks = null;
      this.worldLandmarks = null;
      this.fingerSnapshot = this.fingerTracker.update({
        landmarks: null,
        timestampMs: nowMs,
      });
      this.handednessHint = '';
      if (CONFIG.gesture.useV1LegacyMode) {
        this._onLegacyV1Result(null, nowMs);
      } else {
        this._handleMissingOrInvalidFrame(nowMs, true);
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
    this.extendedCount = snap.longExtendedCount;

    // 每个进入抓、恢复或驱动的帧都必须与已确认的右手一致。
    if (snap.handednessLabel !== '右手' || snap.frameHandedness !== '右手') {
      if (CONFIG.gesture.useV1LegacyMode) this.lastSeenMs = nowMs;
      this._handleUnconfirmedRightHand(nowMs, snap);
      this._recordLandmarkFrame(pkt);
      return;
    }
    if (this.handednessHint) this.hintText = '';
    this.handednessHint = '';

    if (CONFIG.gesture.useV1LegacyMode) {
      this._onLegacyV1Result(pkt.landmarks, nowMs);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 检查掌部可信度：若掌部关键点 < 4 可信，进入冻结保持而不胡乱驱动
    if (snap.palmTrustedCount < 4) {
      this._handleMissingOrInvalidFrame(nowMs, false);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 记录近距历史证据（用于丢手原因推断，握拳松手或正常距离移出绝不打近距标记）
    const rawScale = snap.legacyCompatibleScale;
    this._recordScaleEvidence(nowMs, rawScale, snap.tipNearEdgeCount, snap.namedPose);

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

    // 若当前处于 FROZEN_HOLD，检验是否满足 600ms/180ms 内的平滑恢复条件（或真握拳直接释放）
    if (this.state === 'FROZEN_HOLD') {
      if (snap.namedPose === 'FIST') {
        if (this._confirmPose('FIST', CONFIG.gesture.exitFistMs, nowMs)) {
          this.controller.endGestureHold({ withInertia: false });
          this.freezeHold = null;
          this.state = 'FIST';
          this.anchor = null;
          this._recordLandmarkFrame(pkt);
          return;
        }
      }
      this._stepFreezeRecovery(nowMs, snap, tSec);
      this._updateBannerHysteresis(nowMs, rawScale, false);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 正常滤波更新：掌心二维共速 One Euro + 绝对尺度滤波
    const filtPalm = this.palmFilter2D.filter(snap.palmMirrorX, snap.palmMirrorY, tSec);
    const filtAbsScale = this.absScaleFilter.filter(rawScale, tSec);
    this.palmPos = filtPalm;
    this.palmScale = filtAbsScale;

    if (snap.palmAllTrusted) {
      this.lastTrustedPalm = {
        x: snap.palmMirrorX,
        y: snap.palmMirrorY,
        scale: rawScale,
        scaleDistances: snap.scaleDistances,
        ms: nowMs,
      };
    }

    // 触控抢占检测
    if (
      this.state === 'GRABBED' &&
      this.anchor &&
      this.controller.pointerOverrideCounter !== this.anchor.overrideToken
    ) {
      this.state = 'IDLE_HAND';
      this.anchor = null;
      this.poseTimer = { type: null, startMs: 0, frames: 0 };
    }

    // 未抓握态：锚定距离引导 + 张掌进入判定
    if (this.state !== 'GRABBED') {
      this._handleUngrabbedState(nowMs, snap, filtPalm, filtAbsScale, tSec);
      this._updateBannerHysteresis(nowMs, filtAbsScale, false);
      this._recordLandmarkFrame(pkt);
      return;
    }

    // 已抓握态：先判分区（正常 <=0.25 / 接近 0.25-0.29 / 近距保护 >=0.29 或掌根贴边）
    const inNearProtect =
      filtAbsScale >= CONFIG.gesture.zoneWarnMax ||
      snap.palmRootNearEdge ||
      !snap.palmAllTrusted;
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

    // 抓握退出判定：
    // - 看见真握拳（>=3 长指可信真弯曲）走 50ms 快速释放通道（即便在近距区，真握拳也立即松手）
    // - 近距保护区暂停「非张掌退出」，防止手指贴边看不见被误判松手
    // - 正常/接近区若持续处于非张掌且非保活 (HALF_GRIP) >= 120ms 退出
    if (snap.namedPose === 'FIST') {
      if (this._confirmPose('FIST', CONFIG.gesture.exitFistMs, nowMs)) {
        // 主动握拳松手：清除近距原因，绝不误报强提示！
        this.nearEvidenceUntilMs = -1e9;
        this.controller.endGestureHold({ withInertia: true });
        this.state = 'FIST';
        this.anchor = null;
        this.hintText = '';
        this._updateBannerHysteresis(nowMs, filtAbsScale, false);
        this._recordLandmarkFrame(pkt);
        return;
      }
    } else if (
      !inNearProtect &&
      snap.namedPose !== 'OPEN_PALM' &&
      snap.namedPose !== 'PARTIAL_OPEN_KEEPALIVE' &&
      snap.longTrustedCount >= 3
    ) {
      if (this._confirmPose('EXIT_HOLD', CONFIG.gesture.exitHoldMs, nowMs)) {
        this.controller.endGestureHold({ withInertia: true });
        this.state = 'IDLE_HAND';
        this.anchor = null;
        this._updateBannerHysteresis(nowMs, filtAbsScale, false);
        this._recordLandmarkFrame(pkt);
        return;
      }
    } else {
      this._resetPoseTimerIfNot('NONE');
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
      inNearProtect,
    });
    this._updateBannerHysteresis(nowMs, filtAbsScale, inNearProtect);
    this._recordLandmarkFrame(pkt);
  }

  _handleUnconfirmedRightHand(nowMs, snap) {
    const confirmedLeft = snap.handednessLabel === '左手' && snap.frameHandedness === '左手';
    const holding = this.state === 'GRABBED' || this.state === 'FROZEN_HOLD';
    if (holding && !confirmedLeft && !CONFIG.gesture.useV1LegacyMode) {
      this._enterOrStepFreezeHold(nowMs);
      if (this.freezeHold) this.freezeHold.recoverFrames = 0;
    } else {
      if (holding) this.controller.endGestureHold({ withInertia: false });
      this.freezeHold = null;
      this.anchor = null;
      this.state = 'IDLE_HAND';
      this.rangeZone = 'NONE';
      this.rawPrev = null;
      this.lastTrustedPalm = null;
      this.palmFilter2D.reset();
      this.absScaleFilter.reset();
      this.scaleHistory.length = 0;
      this.nearEvidenceUntilMs = -Infinity;
      this.openStreak = 0;
    }

    this._resetPoseTimerIfNot('NONE');
    this.banner.active = false;
    this.palmScale = 0;
    if (snap.palmTrustedCount >= CONFIG.fingers.minPalmTrustedForAnchor) {
      this.palmPos = { x: snap.palmMirrorX, y: snap.palmMirrorY };
    }
    this.handednessHint = confirmedLeft ? '请用右手' : '把右手掌心对准摄像头';
    this.hintText = this.handednessHint;
    this.anchorGuideInfo = { ready: false, distCm: 0, scale: 0, label: this.handednessHint };
  }

  _handleUngrabbedState(nowMs, snap, filtPalm, filtAbsScale, tSec) {
    const cfg = CONFIG.gesture;
    const distCm = Math.round(cfg.distEstK / Math.max(0.04, filtAbsScale));

    if (filtAbsScale < cfg.minPalmScale) {
      this.state = 'TOO_FAR';
      this.rangeZone = 'TOO_FAR';
      this.hintText = '靠近一点';
      this.anchorGuideInfo = { ready: false, distCm, scale: filtAbsScale, label: '太远 · 请靠近一点' };
      this._resetPoseTimerIfNot('NONE');
      return;
    }

    if (filtAbsScale >= cfg.zoneWarnMax) {
      this.state = 'TOO_CLOSE';
      this.rangeZone = 'NEAR_PROTECT';
      this.nearEvidenceUntilMs = nowMs + cfg.nearReasonMemoryMs;
      this.hintText = '往后一点再张掌';
      this._triggerBanner(nowMs, 'strong', '手太近了，往后一点');
      this.anchorGuideInfo = { ready: false, distCm, scale: filtAbsScale, label: '手太近 · 往后一点' };
      this._resetPoseTimerIfNot('NONE');
      return;
    }

    this.rangeZone = 'ANCHOR_GUIDE';
    if (filtAbsScale > cfg.anchorAllowMax) {
      this.hintText = '往后一点再张掌';
      this.anchorGuideInfo = {
        ready: false,
        distCm,
        scale: filtAbsScale,
        label: `约 ${distCm}cm · 往后一点再张掌`,
      };
    } else if (filtAbsScale < cfg.anchorAllowMin) {
      this.hintText = '略靠近更稳';
      this.anchorGuideInfo = {
        ready: true,
        distCm,
        scale: filtAbsScale,
        label: `约 ${distCm}cm · 可靠近至 40cm`,
      };
    } else {
      const ideal = filtAbsScale >= cfg.anchorReadyMin && filtAbsScale <= cfg.anchorReadyMax;
      this.hintText = '';
      this.anchorGuideInfo = {
        ready: true,
        ideal,
        distCm,
        scale: filtAbsScale,
        label: ideal ? `距离合适 (~${distCm}cm) · 张掌抓取` : `约 ${distCm}cm · 张掌抓取`,
      };
    }

    // 允许锚定范围：0.058 .. 0.25（>0.20 给引导提示但 <=0.25 仍允许抓握以防卡手；>=0.29 禁止新锚定）
    const canNewAnchor =
      filtAbsScale <= cfg.zoneNormalMax &&
      snap.palmTrustedCount >= CONFIG.fingers.minPalmTrustedForAnchor;

    if (snap.namedPose === 'OPEN_PALM' && canNewAnchor && this.controller.activeSource !== 'pointer') {
      if (this._confirmPose('OPEN_PALM', cfg.enterOpenMs, nowMs)) {
        const ok = this._anchorAtCurrentViewV11(filtPalm, filtAbsScale, snap.scaleDistances, nowMs, tSec);
        if (ok) {
          this.state = 'GRABBED';
          this.hintText = '';
        }
      } else {
        this.state = 'IDLE_HAND';
      }
    } else if (snap.namedPose === 'FIST') {
      if (this._confirmPose('FIST_IDLE', cfg.exitFistMs, nowMs)) {
        this.state = 'FIST';
      }
    } else {
      this._resetPoseTimerIfNot('NONE');
      this.state = 'IDLE_HAND';
    }
  }

  _anchorAtCurrentViewV11(filtPalm, filtAbsScale, scaleDistances, nowMs, tSec) {
    const snapPose = this.controller.beginGestureHold();
    if (!snapPose) return false;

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

  _driveGrabbedV11({ nowMs, dtSec, tSec, snap, filtPalm, inNearProtect }) {
    if (!this.anchor) return;
    const cfg = CONFIG.gesture;

    const zoneX = mapActiveZone(filtPalm.x);
    const zoneY = mapActiveZone(filtPalm.y);

    // 1. 计算五距离中位数尺度比并取 ln(scaleRatio) 走 One Euro 滤波
    const freezeZoom = inNearProtect || !snap.allScalePairsValid;
    const prevRawLS = this.prevRawLogS ?? 0;
    const prevFiltLS = this.prevFiltLogS ?? 0;
    let rawLogRatio = prevRawLS;
    if (!freezeZoom) {
      const ratio = computeMedianScaleRatio(snap.scaleDistances, this.anchor.scaleDistances) ?? 1;
      // 有效 scale 封顶 min(anchor * 1.45, 0.30)
      const maxEffScale = Math.min(
        this.anchor.scale * cfg.effectiveScaleRatioCap,
        cfg.effectiveScaleAbsCap
      );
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

    // 3. 旋转二维位移滞回死区（启动半径 0.0015 画幅；100ms 位置直径 <=0.0008 且速度 <0.008 重锁）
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

    // 掌点可信时保旋转
    if (snap.palmTrustedCount >= 4) {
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
      const clampedNext = Math.max(0, Math.min(maxLogZ, unclampedNext));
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
    });
  }

  _handleMissingOrInvalidFrame(nowMs, isEmptyFrame) {
    const cfg = CONFIG.gesture;
    if (isEmptyFrame) {
      if (this.emptyFrameSinceMs === null) {
        this.emptyFrameSinceMs = nowMs;
      }
      const emptyDur = nowMs - this.emptyFrameSinceMs;
      const hasNearMemory = nowMs <= this.nearEvidenceUntilMs || this._inferNearLoss(nowMs);
      if (hasNearMemory && emptyDur >= cfg.nearEmptyTriggerMs) {
        this.nearEvidenceUntilMs = Math.max(this.nearEvidenceUntilMs, nowMs + cfg.nearReasonMemoryMs);
        this._triggerBanner(nowMs, 'strong', '试着把手往后一点');
      }
    }

    if (this.state === 'GRABBED' || this.state === 'FROZEN_HOLD') {
      this._enterOrStepFreezeHold(nowMs);
      return;
    }

    // 非抓握态超时回到 NO_HAND
    if (this.state !== 'NO_HAND' && nowMs - this.lastSeenMs >= cfg.normalHoldWindowMs) {
      this.state = 'NO_HAND';
      this.hintText = '';
    }
    this._updateBannerHysteresis(nowMs, 0, false);
  }

  _enterOrStepFreezeHold(nowMs) {
    const cfg = CONFIG.gesture;
    if (this.state !== 'FROZEN_HOLD' || !this.freezeHold) {
      // 首帧立即冻结到当前渲染姿态，清零弹簧与惯性速度！
      this.controller.freezeGestureAtCurrentPose();
      const hasNear = nowMs <= this.nearEvidenceUntilMs || this._inferNearLoss(nowMs);
      this.state = 'FROZEN_HOLD';
      this.freezeHold = {
        startMs: nowMs,
        windowMs: hasNear ? cfg.nearHoldWindowMs : cfg.normalHoldWindowMs,
        hasNearEvidence: hasNear,
        recoverFrames: 0,
      };
      return;
    }

    const effWindow = this.freezeHold.windowMs + (this.freezeHold.recoverFrames > 0 ? 90 : 0);
    if (nowMs - this.freezeHold.startMs >= effWindow) {
      // 超时无惯性释放（绝不甩地球）
      this.controller.endGestureHold({ withInertia: false });
      this.freezeHold = null;
      this.anchor = null;
      this.state = 'NO_HAND';
      this.hintText = '';
    }
  }

  _stepFreezeRecovery(nowMs, snap, tSec) {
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
      snap.palmAllTrusted &&
      (snap.namedPose === 'OPEN_PALM' ||
        snap.namedPose === 'PARTIAL_OPEN_KEEPALIVE' ||
        snap.namedPose === 'HALF_GRIP');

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

  _recordScaleEvidence(nowMs, rawScale, tipNearEdgeCount, namedPose) {
    const cfg = CONFIG.gesture;
    const cutoff = nowMs - 400;
    while (this.scaleHistory.length > 0 && this.scaleHistory[0].ms < cutoff) {
      this.scaleHistory.shift();
    }
    // 握拳态不记录近距推进证据，确保主动握拳 0 误报
    if (namedPose === 'FIST') return;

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
          this.controller.endGestureHold({ withInertia: true });
        }
        this.resetAll();
      }
      return;
    }

    if (this.state === 'GRABBED' && nowMs - this.lastSeenMs >= 95) {
      this._handleMissingOrInvalidFrame(nowMs, true);
    } else if (this.state === 'FROZEN_HOLD') {
      this._enterOrStepFreezeHold(nowMs);
      this._handleMissingOrInvalidFrame(nowMs, true);
    } else if (this.banner.active) {
      this._updateBannerHysteresis(nowMs, this.palmScale, false);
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
          this.controller.endGestureHold({ withInertia: true });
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
      this.controller.endGestureHold({ withInertia: true });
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
    this.accumLogZoom = Math.max(0, Math.min(Math.log(CONFIG.camera.maxZoom), Math.log(this.anchor.zoom) + dzLog * 2.6 * ramp));
    this.controller.setGestureTarget({ lon: this.accumLon, lat: this.accumLat, zoom: Math.exp(this.accumLogZoom), dtSec: dtDetSec });
  }

  getStatusLabelZh() {
    if (!this.enabled) return '触控 / 鼠标';
    if (this.handednessHint) return this.handednessHint;
    switch (this.state) {
      case 'GRABBED':
        if (this.rangeZone === 'NEAR_PROTECT') return '近距保护 · 往后一点';
        if (this.rangeZone === 'APPROACHING') return '张掌抓住 · 略偏近';
        return '张掌抓住';
      case 'FROZEN_HOLD':
        return '保持姿态 · 等待手恢复';
      case 'FIST':
        return '握拳松开';
      case 'TOO_FAR':
        return '手偏远 · 请靠近一点';
      case 'TOO_CLOSE':
        return '手太近 · 请往后一点';
      case 'IDLE_HAND':
        if (this.fingerSnapshot?.isPinching) return '已识别捏合 · 张掌抓取';
        return this.anchorGuideInfo?.label || '已识别手 · 张掌抓取';
      default:
        return '等待手入画';
    }
  }
}
